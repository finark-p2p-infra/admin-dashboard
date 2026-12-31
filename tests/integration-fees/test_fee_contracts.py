"""Exercise Fee API contracts against an isolated service and PostgreSQL database."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import os
from pathlib import Path
import time
import unittest
import urllib.error
import urllib.request
import uuid

from fee_history import command_headers, config_headers, history_headers, preview_headers, rounding_headers

FEE_URL = os.environ['FEE_URL']
APPROVER = '10000000-0000-4000-8000-000000000003'
ADMIN_ID = str(uuid.uuid4())
ADMIN = {'X-Admin-User-Id': ADMIN_ID}
CONFIGS = '/api/v1/admin/fees/configs'
ROUNDING = '/api/v1/admin/fees/rounding'
CREATOR = 'OFFER_CREATOR_FEE'
MATCHER = 'MATCHER_FEE'


def call(method, path, body=None, headers=None):
    """Send an HTTP request and return status and a precision-preserving JSON body."""
    request = urllib.request.Request(
        FEE_URL + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={'Content-Type': 'application/json', **(headers or {})},
    )
    try:
        response = urllib.request.urlopen(request, timeout=15)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        payload = response.read()
        try:
            return response.status, json.loads(payload, parse_float=Decimal) if payload else None
        except (ValueError, UnicodeDecodeError):
            return response.status, payload.decode(errors='replace')


def creation_headers():
    """Allocate a fresh creation key. Keep the same dictionary for an explicit replay."""
    return {**command_headers('create'), 'Idempotency-Key': str(uuid.uuid4())}


def future(seconds=20):
    """Return an unambiguous future UTC instant accepted by the Fee API."""
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat().replace('+00:00', 'Z')


def wait_for_api():
    """Wait for the isolated issuer and a successful authorized configuration read."""
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if call('GET', CONFIGS + '?size=1', headers=config_headers())[0] == 200:
                return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(2)
    raise RuntimeError('Fee service did not become ready')


class FeeContracts(unittest.TestCase):
    """Verify the API behavior used by the dashboard and settlement integration."""

    @classmethod
    def setUpClass(cls):
        """Require the two signed historical receipts and a successful configuration read."""
        wait_for_api()
        cls.history = json.loads(Path('/receipts/history.json').read_text(), parse_float=Decimal)

    def request(self, expected, method, path, body=None, headers=None):
        """Assert the expected HTTP status and return the decoded response body."""
        status, response = call(method, path, body, headers)
        self.assertEqual(expected, status, f'{method} {path}')
        return response

    def draft(self, **overrides):
        """Build an exchange rule in its receipt currency, or a funding rule in its source currency."""
        role = overrides.get('feeType', CREATOR) in (CREATOR, MATCHER)
        return {'feeType': CREATOR, 'calculationMethod': 'PERCENTAGE', 'currency': 'CAD',
                'value': '0', 'deductionSource': 'RECEIVE' if role else None,
                'deductionSide': 'TARGET' if role else 'SOURCE', 'status': 'DRAFT',
                'effectiveFrom': future(), **overrides}

    def create_config(self, **overrides):
        """Save one draft without reusing another request's version."""
        return self.request(201, 'POST', CONFIGS, self.draft(**overrides), creation_headers())

    def approve(self, expected, draft, previous, grant='approve'):
        """Request approval against the one predecessor that was reviewed."""
        return self.request(expected, 'PATCH', f"{CONFIGS}/{draft['id']}/activate",
                            {'expectedActiveConfigId': previous['id'] if previous else None},
                            command_headers(grant))

    def active(self, kind, currency='CAD'):
        """Require a single active rule for this fee type and currency."""
        page = self.request(200, 'GET', f'{CONFIGS}?feeType={kind}&currency={currency}&status=ACTIVE',
                            headers=config_headers())
        self.assertEqual(1, page['page']['totalElements'])
        return page['content'][0]

    def test_00_read_only_settings(self):
        """Read configuration and rounding independently before any command scenario."""
        self.assertEqual('ACTIVE', self.active(CREATOR)['status'])
        policy = self.request(200, 'GET', ROUNDING, headers=rounding_headers())
        self.assertEqual({'enabled', 'version', 'changedAt', 'changedBy'}, set(policy))
        for path in (CONFIGS, ROUNDING):
            self.request(401, 'GET', path, headers=ADMIN)
            self.request(403, 'GET', path, headers=history_headers())

    def test_00_read_grants_cannot_change_settings(self):
        """Submit real command payloads with a read grant and verify the settings stay unchanged."""
        rule = self.active(CREATOR)
        current = self.request(200, 'GET', ROUNDING, headers=rounding_headers())
        draft = self.draft()
        for method, path, body, grant in (
            ('POST', CONFIGS, draft, config_headers),
            ('POST', CONFIGS + '/preview', {'config': draft, 'grossAmount': 100}, config_headers),
            ('PATCH', f"{CONFIGS}/{rule['id']}/activate", None, config_headers),
            ('PATCH', ROUNDING, {'enabled': not current['enabled'], 'expectedVersion': current['version']},
             rounding_headers),
        ):
            self.request(401, method, path, body, ADMIN)
            self.request(403, method, path, body, ADMIN | grant())
        self.assertEqual(rule, self.active(CREATOR))
        self.assertEqual(current, self.request(200, 'GET', ROUNDING, headers=rounding_headers()))

    def test_01_draft_filters_versions_and_activation(self):
        """Check role and currency scope, explicit zero seeds, method changes and activation timing."""
        seed = self.active(CREATOR)
        others = {(kind, code): self.active(kind, code) for kind in (CREATOR, MATCHER, 'TRANSFER_FEE')
                  for code in ('CAD', 'NGN') if (kind, code) != (CREATOR, 'CAD')}
        for rule in [seed, *others.values()]:
            self.assertEqual(0, rule['value'])
        # This draft must remain in the future even on a cold, resource-constrained service.
        first = self.create_config(currency='cad', effectiveFrom=future(3600))
        second = self.create_config(calculationMethod='FLAT', effectiveFrom=future(3))
        self.assertEqual(('CAD', 'DRAFT', seed['version'] + 1), (first['currency'], first['status'], first['version']))
        self.assertEqual(first['version'] + 1, second['version'])
        page = self.request(200, 'GET', f'{CONFIGS}?feeType={CREATOR}&currency=CAD&status=DRAFT'
                            '&calculationMethod=PERCENTAGE&page=0&size=20', headers=config_headers())
        self.assertEqual([first['id']], [item['id'] for item in page['content']])
        self.assertEqual({'size': 20, 'number': 0, 'totalElements': 1, 'totalPages': 1}, page['page'])
        self.approve(400, first, seed)
        self.assertEqual(seed['id'], self.active(CREATOR)['id'])
        starts = datetime.fromisoformat(second['effectiveFrom'].replace('Z', '+00:00'))
        time.sleep(max(0, (starts - datetime.now(timezone.utc)).total_seconds() + 0.2))
        self.approve(403, second, seed, 'self-approve')
        self.approve(409, second, None)
        activated = self.approve(200, second, seed)
        self.approve(409, second, seed)
        self.assertEqual('ACTIVE', activated['status'])
        self.assertEqual(second['id'], self.active(CREATOR)['id'])
        inactive = self.request(200, 'GET', f'{CONFIGS}?feeType={CREATOR}&currency=CAD&status=INACTIVE',
                                headers=config_headers())
        self.assertIn(seed['id'], [item['id'] for item in inactive['content']])
        for key, rule in others.items():
            self.assertEqual(rule['id'], self.active(*key)['id'])

    def test_02_validate_rules(self):
        """Reject invalid precision, legacy writes, contradictory collection and bounds before saving."""
        for invalid in ({'status': 'ACTIVE'}, {'status': 'INACTIVE'}, {'deductionSource': 'SEND'}, {'deductionSide': 'SOURCE'}, {'feeType': 'TRANSACTION_FEE'},
                        {'calculationMethod': 'FLAT', 'value': '1.001'}, {'value': '-1'}, {'value': '1.0000001'},
                        {'value': '10000000000000'}, {'minFee': '0.01'}, {'value': '1', 'minFee': '2', 'maxFee': '1'},
                        {'minFee': '0.001'}, {'maxFee': '1.001'}, {'feeType': 'TRANSFER_FEE', 'maxFee': '1.001'}):
            self.request(400, 'POST', CONFIGS, self.draft(**invalid), creation_headers())
        self.request(400, 'POST', CONFIGS, self.draft(), command_headers('create'))

    def test_02b_configuration_accepts_precise_decimal_strings(self):
        """Preserve percentages beyond binary precision and compare exact stored monetary bounds."""
        precise = '9007199254740.123456'
        created = self.create_config(feeType='WITHDRAWAL_FEE', value=precise, maxFee='10.00')
        self.assertEqual(Decimal(precise), created['value'])
        page = self.request(200, 'GET', CONFIGS + '?feeType=WITHDRAWAL_FEE&currency=CAD', headers=config_headers())
        saved = next(item for item in page['content'] if item['id'] == created['id'])
        self.assertEqual(Decimal(precise), saved['value'])
        self.assertEqual(10, saved['maxFee'])

    def test_02c_preview_and_paid_activation(self):
        """Verify paid activation, positive net, one rounding step and a return to zero without a restart."""
        for kind in ('DEPOSIT_FEE', 'WITHDRAWAL_FEE', 'TRANSFER_FEE', CREATOR, MATCHER):
            config = self.draft(feeType=kind, value='120', maxFee='10')
            preview = self.request(200, 'POST', CONFIGS + '/preview', {'config': config, 'grossAmount': 100}, command_headers('preview'))
            self.assertEqual(('CAD', 100, 10, 90), tuple(preview[k] for k in ('currency', 'grossAmount', 'feeAmount', 'netAmount')))
            self.assertTrue(preview['activationSupported'])
            self.request(400, 'POST', CONFIGS + '/preview', {'config': config, 'grossAmount': 10}, command_headers('preview'))
            self.request(400, 'POST', CONFIGS + '/preview', {'config': {**config, 'maxFee': None}, 'grossAmount': 100}, command_headers('preview'))
            if kind in ('TRANSFER_FEE', CREATOR, MATCHER):
                prior = self.active(kind)
                self.assertEqual(0, prior['value'])
                paid = self.create_config(feeType=kind, value='120', maxFee='10', effectiveFrom=future(3))
                zero = self.create_config(feeType=kind, value='0', effectiveFrom=future(3))
                starts = datetime.fromisoformat(zero['effectiveFrom'].replace('Z', '+00:00'))
                time.sleep(max(0, (starts - datetime.now(timezone.utc)).total_seconds() + 0.2))
                for rule in (paid, zero):
                    self.approve(200, rule, prior)
                    self.assertEqual(rule['id'], self.active(kind)['id'])
                    self.assertEqual(0, self.active(kind, 'NGN')['value'])
                    self.assertGreater(rule['version'], prior['version'])
                    prior = rule
        half = self.request(200, 'POST', CONFIGS + '/preview', {'config': self.draft(value='0.5'), 'grossAmount': 1}, command_headers('preview'))
        self.assertEqual((Decimal('0.01'), Decimal('0.99')), (half['feeAmount'], half['netAmount']))

    def test_02d_rounding_changes_are_versioned(self):
        """Use the current rounding version, reject stale edits and restore collection."""
        current = self.request(200, 'GET', ROUNDING, headers=rounding_headers())
        self.assertTrue(current['enabled'])
        self.assertIsNone(current['changedBy'])
        for enabled in (False, True):
            patch = {'enabled': enabled, 'expectedVersion': current['version']}
            saved = self.request(200, 'PATCH', ROUNDING, patch, ADMIN | command_headers('update'))
            self.assertEqual(current['version'] + 1, saved['version'])
            self.assertEqual((enabled, APPROVER), (saved['enabled'], saved['changedBy']))
            self.assertTrue(datetime.fromisoformat(saved['changedAt'].replace('Z', '+00:00')).tzinfo)
            self.request(409, 'PATCH', ROUNDING, patch, ADMIN | command_headers('update'))
            self.assertEqual(saved, self.request(200, 'GET', ROUNDING, headers=rounding_headers()))
            current = saved

    def test_active_pricing_rejects_malformed_input(self):
        """Distinguish untrusted requests from signed parser checks without reflecting request content."""
        path = '/api/v1/fees/preview'
        for method, media, status in [('POST', 'application/json', 400), ('POST', 'text/plain', 415)]:
            for authority, expected in [({}, 401), (preview_headers('pricing'), status)]:
                probe = urllib.request.Request(FEE_URL + path, method=method, data=b'privateErrProbe',
                                               headers={'Content-Type': media, **authority})
                with self.assertRaises(urllib.error.HTTPError) as refusal:
                    urllib.request.urlopen(probe, timeout=10)
                with refusal.exception as response:
                    self.assertEqual(expected, response.status)
                    self.assertNotIn(b'privateErrProbe', response.read())
        self.request(401, 'PATCH', path, {})

    def test_03_history_contains_both_locked_participant_fees(self):
        """Only participant grants can preview. Compare both receipts with separately signed history."""
        body, quoted = self.history['pair']
        transaction = body['transactionId']
        path = '/api/v1/fees/settlements/participant-preview'
        for participant in body['participants']:
            terms = {key: value for key, value in participant.items() if key != 'userId'}
            self.request(401, 'POST', path, terms, {'X-User-Id': participant['userId']})
            self.request(403, 'POST', path, terms, preview_headers('pricing'))
            preview = self.request(200, 'POST', path, terms, preview_headers('participant'))
            rule = self.active(CREATOR if terms['role'] == 'CREATOR' else MATCHER, terms['receiveCurrency'])
            self.assertEqual(rule['id'], preview['feeConfigId'])
            self.assertEqual(0, preview['feeAmount'])
        headers = {'Idempotency-Key': str(uuid.uuid4()), 'X-Service-Name': 'transaction-settlement-api'}
        self.request(401, 'POST', '/internal/api/v1/fees/settlements/calculate-participants', body, headers)
        participants = quoted['participants']
        self.assertEqual(2, len(participants))
        self.assertEqual({'CAD', 'NGN'}, {item['feeCurrency'] for item in participants})
        self.assertEqual([0, 0], [item['feeAmount'] for item in participants])
        self.assertEqual([Decimal('100'), Decimal('100000')], [item['totalSendDebitAmount'] for item in participants])
        self.assertEqual([100000, 100], [item['netReceiveAmount'] for item in participants])
        history = f'/api/v1/admin/fees/calculations?referenceId={transaction}&referenceType=TRANSACTION_PARTICIPANT&page=0&size=20'
        self.request(401, 'GET', history)
        self.request(401, 'GET', history, headers={'X-Admin-User': 'true'})
        self.request(400, 'GET', '/api/v1/admin/fees/calculations?referenceType=TRANSACTION_PARTICIPANT', headers=history_headers())
        snapshots = self.request(200, 'GET', history, headers=history_headers())
        self.assertEqual(2, len(snapshots['content']))
        self.assertIn('page', snapshots)
        self.assertEqual({'size': 20, 'number': 0, 'totalElements': 2, 'totalPages': 1}, snapshots['page'])
        self.assertEqual({'CAD', 'NGN'}, {item['feeCurrency'] for item in snapshots['content']})
        self.assertTrue(all(item['status'] == 'LOCKED' for item in snapshots['content']))
        self.assertTrue(all(item['referenceId'] == transaction for item in snapshots['content']))
        self.assertEqual({p['userId'] for p in body['participants']}, {item['payerUserId'] for item in snapshots['content']})
        self.assertEqual({'CREATOR', 'MATCHER'}, {item['participantRole'] for item in snapshots['content']})
        wrong = self.request(200, 'GET', f'/api/v1/admin/fees/calculations?referenceId={transaction}&referenceType=TRANSACTION', headers=history_headers())
        self.assertEqual(0, wrong['page']['totalElements'])

    def test_04_recover_draft_by_original_key(self):
        """An explicit replay returns the same receipt. Only a deliberate new key creates a new version."""
        body = self.draft(feeType='WITHDRAWAL_FEE', calculationMethod='FLAT', currency='NGN', value='1.25')
        headers = creation_headers()
        first = self.request(201, 'POST', CONFIGS, body, headers)
        self.assertEqual(first, self.request(201, 'POST', CONFIGS, body, headers))
        self.request(409, 'POST', CONFIGS, {**body, 'value': '2.00'}, headers)
        second = self.request(201, 'POST', CONFIGS, body, creation_headers())
        self.assertNotEqual(first['id'], second['id'])
        self.assertEqual(first['version'] + 1, second['version'])

    def test_05_transfer_history_has_no_participant_role(self):
        """Verify pricing access independently of the Transfer service's historical calculation."""
        request, _ = self.history['transfer']
        transfer_id = request['transferId']
        path = '/api/v1/fees/preview'
        terms = {'context': 'SEND', 'feeType': 'TRANSFER_FEE', 'sourceCurrency': 'CAD', 'amount': 100}
        self.request(401, 'POST', path, terms)
        self.request(403, 'POST', path, terms, command_headers('preview'))
        price = self.request(200, 'POST', path, terms, preview_headers('pricing'))
        self.assertEqual((100, 0, 100), (price['totalDebitAmount'], price['feeAmount'], price['netAmount']))
        self.request(401, 'POST', '/internal/api/v1/fees/transfers/calculate', request,
                     {'Idempotency-Key': str(uuid.uuid4()), 'X-Service-Name': 'transfer-api'})
        history = self.request(200, 'GET', f'/api/v1/admin/fees/calculations?referenceId={transfer_id}&referenceType=TRANSFER',
                               headers=history_headers())
        self.assertEqual(1, history['page']['totalElements'])
        row = history['content'][0]
        self.assertEqual('TRANSFER', row['referenceType'])
        self.assertEqual('CALCULATED', row['status'])
        self.assertEqual(request['userId'], row['payerUserId'])
        self.assertEqual(0, row['feeAmount'])
        self.assertIsNone(row['participantRole'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
