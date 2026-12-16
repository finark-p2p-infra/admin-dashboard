"""Exercise Fee API contracts against an isolated service and PostgreSQL database."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
import os
import time
import unittest
import urllib.error
import urllib.request
import uuid

FEE_URL = os.environ['FEE_URL']
ADMIN_ID = str(uuid.uuid4())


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


def future(seconds=20):
    """Return an unambiguous future UTC instant accepted by the Fee API."""
    return (datetime.now(timezone.utc) + timedelta(seconds=seconds)).isoformat().replace('+00:00', 'Z')


def wait_for_api():
    """Wait for the real configuration controller to become available."""
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if call('GET', '/api/v1/admin/fees/configs?size=1')[0] == 200:
                return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(2)
    raise RuntimeError('Fee service did not become ready')


class FeeContracts(unittest.TestCase):
    """Verify the API behavior used by the dashboard and settlement integration."""

    @classmethod
    def setUpClass(cls):
        """Wait for schema migrations and the configuration endpoint."""
        wait_for_api()

    def request(self, expected, method, path, body=None, headers=None):
        """Assert the expected HTTP status and return the decoded response body."""
        status, response = call(method, path, body, headers)
        self.assertEqual(expected, status, f'{method} {path}: {response}')
        return response

    def create_config(self, **overrides):
        """Create a test configuration with a unique request and placeholder admin ID."""
        body = {'feeType': 'TRANSACTION_FEE', 'calculationMethod': 'PERCENTAGE', 'currency': 'CAD',
                'value': 1, 'deductionSource': 'SEND', 'effectiveFrom': future(), **overrides}
        return self.request(201, 'POST', '/api/v1/admin/fees/configs', body, {'X-Admin-User-Id': ADMIN_ID})

    def test_01_draft_filters_versions_and_activation(self):
        """Check draft creation, filtering, activation, and future-replacement safeguards."""
        first = self.create_config(feeType='FX_SPREAD', currency='cad', deductionSource=None,
                                   deductionSide='SOURCE', effectiveFrom=future(5))
        self.assertEqual('DRAFT', first['status'])
        self.assertEqual('CAD', first['currency'])
        self.assertEqual(1, first['version'])
        second = self.create_config(feeType='FX_SPREAD', currency='CAD', deductionSource=None,
                                    deductionSide='SOURCE', effectiveFrom=future(10))
        self.assertEqual(2, second['version'])
        page = self.request(200, 'GET', '/api/v1/admin/fees/configs?feeType=FX_SPREAD&currency=CAD&status=DRAFT&calculationMethod=PERCENTAGE&page=0&size=20')
        self.assertEqual({first['id'], second['id']}, {item['id'] for item in page['content']})
        self.assertEqual({'size': 20, 'number': 0, 'totalElements': 2, 'totalPages': 1}, page['page'])
        activated = self.request(200, 'PATCH', f"/api/v1/admin/fees/configs/{first['id']}/activate", headers={'X-Admin-User-Id': ADMIN_ID})
        self.assertEqual('ACTIVE', activated['status'])
        # A scheduled rule cannot displace an already active rule before its effective time.
        self.request(400, 'PATCH', f"/api/v1/admin/fees/configs/{second['id']}/activate", headers={'X-Admin-User-Id': ADMIN_ID})
        active = self.request(200, 'GET', '/api/v1/admin/fees/configs?feeType=FX_SPREAD&currency=CAD&status=ACTIVE')
        self.assertEqual([first['id']], [item['id'] for item in active['content']])
        # Once eligible, activation replaces the previous active rule for the same type and currency.
        starts = datetime.fromisoformat(second['effectiveFrom'].replace('Z', '+00:00'))
        time.sleep(max(0, (starts - datetime.now(timezone.utc)).total_seconds() + 0.2))
        replacement = self.request(200, 'PATCH', f"/api/v1/admin/fees/configs/{second['id']}/activate", headers={'X-Admin-User-Id': ADMIN_ID})
        self.assertEqual('ACTIVE', replacement['status'])
        active = self.request(200, 'GET', '/api/v1/admin/fees/configs?feeType=FX_SPREAD&currency=CAD&status=ACTIVE')
        self.assertEqual([second['id']], [item['id'] for item in active['content']])
        inactive = self.request(200, 'GET', '/api/v1/admin/fees/configs?feeType=FX_SPREAD&currency=CAD&status=INACTIVE')
        self.assertEqual([first['id']], [item['id'] for item in inactive['content']])

    def test_02_transaction_fee_side_defaults_and_validation(self):
        """Verify available-balance currency defaults and reject inconsistent sides."""
        source = self.create_config(currency='NGN', deductionSource='AVAILABLE', deductionSide=None)
        self.assertEqual('SOURCE', source['deductionSide'])
        self.assertEqual('AVAILABLE', source['deductionSource'])
        target = self.create_config(currency='NGN', deductionSource='AVAILABLE', deductionSide='TARGET')
        self.assertEqual('TARGET', target['deductionSide'])
        invalid = {'feeType': 'TRANSACTION_FEE', 'currency': 'CAD', 'calculationMethod': 'PERCENTAGE',
                   'value': 1, 'deductionSource': 'SEND', 'deductionSide': 'TARGET', 'effectiveFrom': future()}
        self.request(400, 'POST', '/api/v1/admin/fees/configs', invalid, {'X-Admin-User-Id': ADMIN_ID})
        self.request(400, 'POST', '/api/v1/admin/fees/configs', invalid)

    def test_02b_configuration_accepts_precise_decimal_strings(self):
        """Ensure the write contract preserves decimal amounts beyond JavaScript float precision."""
        precise = '9007199254740.123456'
        created = self.create_config(feeType='WITHDRAWAL_FEE', currency='CAD', calculationMethod='FLAT',
                                     value=precise, deductionSource=None, deductionSide='SOURCE')
        self.assertEqual(Decimal(precise), Decimal(str(created['value'])))
        page = self.request(200, 'GET', '/api/v1/admin/fees/configs?feeType=WITHDRAWAL_FEE&currency=CAD')
        saved = next(item for item in page['content'] if item['id'] == created['id'])
        self.assertEqual(Decimal(precise), Decimal(str(saved['value'])))

    def test_02c_participant_amounts_and_percentage(self):
        """Require exact receiving-currency limits without reducing percentage precision."""
        terms = dict(deductionSource='RECEIVE', deductionSide='TARGET')
        fee = self.create_config(**terms, value='1.123456', minFee='0.0100')
        self.assertEqual(Decimal('1.123456'), fee['value'])
        self.assertEqual(Decimal('0.01'), fee['minFee'])
        for invalid in ({'calculationMethod': 'FLAT', 'value': '1.001'}, {'minFee': '0.001'}, {'maxFee': '1.001'}):
            body = {'feeType': 'TRANSACTION_FEE', 'currency': 'CAD', 'calculationMethod': 'PERCENTAGE',
                    'value': 1, 'effectiveFrom': future(), **terms, **invalid}
            self.request(400, 'POST', '/api/v1/admin/fees/configs', body, {'X-Admin-User-Id': ADMIN_ID})

    def test_03_history_contains_both_locked_participant_fees(self):
        """Check receive-side fees, unaltered debits, net receipts and the locked history."""
        for currency in ('CAD', 'NGN'):
            created = self.create_config(currency=currency, deductionSource='RECEIVE', status='ACTIVE', effectiveFrom=future(3))
            self.assertEqual('TARGET', created['deductionSide'])
        time.sleep(4)
        transaction = str(uuid.uuid4())
        body = {'transactionId': transaction, 'matchId': str(uuid.uuid4()), 'participants': [
            {'role': 'CREATOR', 'userId': str(uuid.uuid4()), 'sendCurrency': 'CAD', 'receiveCurrency': 'NGN',
             'sendAmount': 100, 'receiveAmount': 100000},
            {'role': 'MATCHER', 'userId': str(uuid.uuid4()), 'sendCurrency': 'NGN', 'receiveCurrency': 'CAD',
             'sendAmount': 100000, 'receiveAmount': 100},
        ]}
        headers = {'Idempotency-Key': str(uuid.uuid4()), 'X-Service-Name': 'transaction-settlement-api'}
        quoted = self.request(200, 'POST', '/internal/api/v1/fees/settlements/calculate-participants', body, headers)
        participants = quoted['participants']
        self.assertEqual(2, len(participants))
        self.assertEqual({'CAD', 'NGN'}, {item['feeCurrency'] for item in participants})
        self.assertEqual([Decimal('1000'), Decimal('1')], [item['feeAmount'] for item in participants])
        self.assertEqual([Decimal('100'), Decimal('100000')], [item['totalSendDebitAmount'] for item in participants])
        self.assertEqual([Decimal('99000'), Decimal('99')], [item['netReceiveAmount'] for item in participants])
        history = f'/api/v1/admin/fees/calculations?referenceId={transaction}&referenceType=TRANSACTION_PARTICIPANT&page=0&size=20'
        self.request(403, 'GET', history)
        self.request(400, 'GET', '/api/v1/admin/fees/calculations?referenceType=TRANSACTION_PARTICIPANT', headers={'X-Admin-User': 'true'})
        snapshots = self.request(200, 'GET', history, headers={'X-Admin-User': 'true'})
        self.assertEqual(2, len(snapshots['content']), f'History response: {snapshots}')
        self.assertIn('page', snapshots, f'History response: {snapshots}')
        self.assertEqual({'size': 20, 'number': 0, 'totalElements': 2, 'totalPages': 1}, snapshots['page'])
        self.assertEqual({'CAD', 'NGN'}, {item['feeCurrency'] for item in snapshots['content']})
        self.assertTrue(all(item['status'] == 'LOCKED' for item in snapshots['content']))
        self.assertTrue(all(item['referenceId'] == transaction for item in snapshots['content']))
        self.assertEqual({p['userId'] for p in body['participants']}, {item['payerUserId'] for item in snapshots['content']})
        self.assertEqual({'CREATOR', 'MATCHER'}, {item['participantRole'] for item in snapshots['content']})
        wrong = self.request(200, 'GET', f'/api/v1/admin/fees/calculations?referenceId={transaction}&referenceType=TRANSACTION', headers={'X-Admin-User': 'true'})
        self.assertEqual(0, wrong['page']['totalElements'])

    def test_04_duplicate_draft_submission_creates_another_record(self):
        """Demonstrate why an uncertain create response must be reconciled before resubmission."""
        body = {'feeType': 'WITHDRAWAL_FEE', 'calculationMethod': 'FLAT', 'currency': 'NGN',
                'value': '1.2500', 'deductionSide': 'SOURCE', 'effectiveFrom': future()}
        headers = {'X-Admin-User-Id': ADMIN_ID}
        first = self.request(201, 'POST', '/api/v1/admin/fees/configs', body, headers)
        second = self.request(201, 'POST', '/api/v1/admin/fees/configs', body, headers)
        self.assertNotEqual(first['id'], second['id'])
        self.assertEqual(first['version'] + 1, second['version'])

    def test_05_transfer_history_has_nullable_participant_fields(self):
        """Keep legacy transfer history compatible with the participant-aware response."""
        self.create_config(feeType='TRANSFER_FEE', currency='CAD', calculationMethod='FLAT', value=2,
                           deductionSource=None, deductionSide='SOURCE', status='ACTIVE', effectiveFrom=future(3))
        time.sleep(4)
        transfer_id = str(uuid.uuid4())
        request = {'transferId': transfer_id, 'userId': str(uuid.uuid4()), 'feeType': 'TRANSFER_FEE',
                   'currency': 'CAD', 'amount': 100, 'transferMethod': 'BANK_TRANSFER'}
        self.request(200, 'POST', '/internal/api/v1/fees/transfers/calculate', request,
                     {'Idempotency-Key': str(uuid.uuid4()), 'X-Service-Name': 'transfer-api'})
        history = self.request(200, 'GET', f'/api/v1/admin/fees/calculations?referenceId={transfer_id}&referenceType=TRANSFER',
                               headers={'X-Admin-User': 'true'})
        self.assertEqual(1, history['page']['totalElements'])
        row = history['content'][0]
        self.assertEqual('TRANSFER', row['referenceType'])
        self.assertEqual('PREVIEWED', row['status'])
        self.assertIsNone(row['payerUserId'])
        self.assertIsNone(row['participantRole'])


if __name__ == '__main__':
    unittest.main(verbosity=2)
