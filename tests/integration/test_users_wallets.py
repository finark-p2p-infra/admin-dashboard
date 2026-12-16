"""Exercise the dashboard contracts against real, isolated User and Wallet APIs."""

import json
import os
import threading
import time
import unittest
import urllib.error
import urllib.parse
import urllib.request
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

USER = os.environ["USER_URL"]
WALLET = os.environ["WALLET_URL"]


class LoseFirstSuccessfulWalletResponse:
    """Forward the write, then simulate a failed gateway response once it has committed."""

    def __enter__(self):
        """Start an isolated proxy that hides the first successful wallet response."""
        proxy = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                """Forward the request and replace the first successful response with a 503."""
                body = self.rfile.read(int(self.headers["Content-Length"]))
                request = urllib.request.Request(
                    WALLET + self.path, method="POST", data=body,
                    headers={"Content-Type": self.headers["Content-Type"],
                             "Idempotency-Key": self.headers["Idempotency-Key"]},
                )
                try:
                    response = urllib.request.urlopen(request, timeout=10)
                except urllib.error.HTTPError as error:
                    response = error
                with response:
                    status = response.status
                    payload = response.read()
                if status == 201 and proxy.first_created is None:
                    proxy.first_created = json.loads(payload)
                    status = 503
                    payload = json.dumps({"errorCode": "SIMULATED_RESPONSE_LOSS"}).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            def log_message(self, format, *args):
                """Suppress routine HTTP access logs in test output."""
                pass

        self.first_created = None
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.url = f"http://127.0.0.1:{self.server.server_port}"
        return self

    def __exit__(self, *args):
        """Stop the proxy thread and release its temporary port."""
        self.server.shutdown()
        self.thread.join()
        self.server.server_close()


def call(base, method, path, body=None, headers=None):
    """Send a JSON request and return its HTTP status and decoded response body."""
    request = urllib.request.Request(
        base + path, method=method,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Content-Type": "application/json", **(headers or {})},
    )
    try:
        response = urllib.request.urlopen(request, timeout=10)
    except urllib.error.HTTPError as error:
        response = error
    with response:
        raw = response.read()
        return response.status, json.loads(raw) if raw else None


def wait_for(base, path, expected):
    """Wait for a service endpoint to return the expected status, or fail on timeout."""
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        try:
            if call(base, "GET", path)[0] == expected:
                return
        except (OSError, urllib.error.URLError):
            pass
        time.sleep(2)
    raise RuntimeError(f"Service did not become ready: {base}")


class AdminUserWalletContracts(unittest.TestCase):
    """Verify User and Wallet contracts using isolated services and databases."""

    @classmethod
    def setUpClass(cls):
        """Wait for both APIs to accept requests before starting the journeys."""
        wait_for(USER, "/api/v1/admin/users?size=1", 200)
        wait_for(WALLET, "/internal/wallets/currencies", 200)

    def request(self, expected, base, method, path, body=None, headers=None):
        """Call an endpoint, assert its expected status, and return the response body."""
        status, payload = call(base, method, path, body, headers)
        self.assertEqual(expected, status, f"{method} {path}: {payload}")
        return payload

    def create_user(self):
        """Create a uniquely addressed test user and return its profile and request."""
        email = f"admin-test-{uuid.uuid4()}@example.com"
        body = {"firstName": "Admin", "lastName": "Journey", "email": email}
        return self.request(201, USER, "POST", "/api/v1/users", body), body

    def test_create_without_wallet_and_find_profile(self):
        """Verify a user can be found by profile and email without creating wallets."""
        user, body = self.create_user()
        user_id = user["userId"]
        self.assertEqual(user_id, self.request(200, USER, "GET", f"/api/v1/admin/users/{user_id}")["userId"])
        email = urllib.parse.quote(body["email"])
        found = self.request(200, USER, "GET", f"/api/v1/admin/users?email={email}")
        self.assertEqual([user_id], [item["userId"] for item in found["content"]])
        available = self.request(200, WALLET, "GET", f"/internal/wallets/users/{user_id}/availability")
        self.assertEqual([], available["wallets"])
        self.assertCountEqual(["CAD", "NGN"], available["availableCurrencies"])
        self.request(409, USER, "POST", "/api/v1/users", body)

    def test_selected_wallets_discovery_and_idempotent_replay(self):
        """Verify active currency precision, selected wallets, and idempotent replay."""
        currencies = self.request(200, WALLET, "GET", "/internal/wallets/currencies")
        self.assertCountEqual(["CAD", "NGN"], currencies["currencies"])
        self.assertEqual({"CAD": 2, "NGN": 2}, currencies["minorUnits"])
        user, _ = self.create_user()
        user_id = user["userId"]
        path = f"/internal/wallets/users/{user_id}"
        headers = {"Idempotency-Key": str(uuid.uuid4())}
        first = self.request(201, WALLET, "POST", path, {"currencies": ["CAD"]}, headers)
        replay = self.request(201, WALLET, "POST", path, {"currencies": ["CAD"]}, headers)
        self.assertEqual(first["wallets"][0]["walletId"], replay["wallets"][0]["walletId"])
        self.request(409, WALLET, "POST", path, {"currencies": ["NGN"]}, headers)
        state = self.request(200, WALLET, "GET", path + "/availability")
        self.assertEqual(["NGN"], state["availableCurrencies"])
        self.assertEqual("CAD", state["wallets"][0]["currency"])
        self.assertIsInstance(state["wallets"][0]["availableBalance"], str)
        second = self.request(201, WALLET, "POST", path, {"currencies": ["NGN"]},
                              {"Idempotency-Key": str(uuid.uuid4())})
        self.assertEqual("NGN", second["wallets"][0]["currency"])
        state = self.request(200, WALLET, "GET", path + "/availability")
        self.assertEqual([], state["availableCurrencies"])
        self.assertCountEqual(["CAD", "NGN"], [wallet["currency"] for wallet in state["wallets"]])

    def test_invalid_currency_does_not_create_a_wallet(self):
        """Ensure an unsupported currency is rejected without creating a wallet."""
        user, _ = self.create_user()
        path = f"/internal/wallets/users/{user['userId']}"
        self.request(400, WALLET, "POST", path, {"currencies": ["ZZZ"]},
                     {"Idempotency-Key": str(uuid.uuid4())})
        state = self.request(200, WALLET, "GET", path + "/availability")
        self.assertEqual([], state["wallets"])

    def test_retry_same_key_after_successful_wallet_response_is_lost(self):
        """Replay a lost successful response without creating a duplicate wallet."""
        user, _ = self.create_user()
        path = f"/internal/wallets/users/{user['userId']}"
        headers = {"Idempotency-Key": str(uuid.uuid4())}
        body = {"currencies": ["CAD"]}
        with LoseFirstSuccessfulWalletResponse() as proxy:
            self.request(503, proxy.url, "POST", path, body, headers)
            self.assertIsNotNone(proxy.first_created, "The first write must succeed upstream before the failure")
            first_wallet_id = proxy.first_created["wallets"][0]["walletId"]

            state = self.request(200, WALLET, "GET", path + "/availability")
            self.assertEqual([first_wallet_id], [wallet["walletId"] for wallet in state["wallets"]])
            self.assertEqual(["NGN"], state["availableCurrencies"])

            replay = self.request(201, proxy.url, "POST", path, body, headers)
            self.assertEqual(first_wallet_id, replay["wallets"][0]["walletId"])
            state = self.request(200, WALLET, "GET", path + "/availability")
            self.assertEqual([first_wallet_id], [wallet["walletId"] for wallet in state["wallets"]])
            self.assertEqual(["NGN"], state["availableCurrencies"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
