"""Create two fixed historical examples in disposable Fee. No test driver can submit a service command."""
import json
from http.client import HTTPConnection
from pathlib import Path
import time
from uuid import UUID


def record(caller, operation, body, key):
    """Send one signed service request and retain only the synthetic request and receipt."""
    connection = HTTPConnection("fee", 8080, timeout=20)
    try:
        token = (Path("/callers") / (caller + "-to-fee")).read_text()
        connection.request("POST", "/internal/api/v1/fees/" + operation, json.dumps(body),
                           {"Content-Type": "application/json", "Authorization": "Bearer " + token,
                            "Idempotency-Key": str(UUID(int=key))})
        response = connection.getresponse()
        if response.status != 200:
            raise SystemExit(f"{caller} fixture returned {response.status}")
        return body, json.loads(response.read())
    finally:
        connection.close()


if __name__ == "__main__":
    pair = record("settlement", "settlements/calculate-participants", {
        "transactionId": str(UUID(int=1)), "matchId": str(UUID(int=2)), "participants": [
            {"role": "CREATOR", "userId": str(UUID(int=3)), "sendCurrency": "CAD", "receiveCurrency": "NGN",
             "sendAmount": 100, "receiveAmount": 100000},
            {"role": "MATCHER", "userId": str(UUID(int=4)), "sendCurrency": "NGN", "receiveCurrency": "CAD",
             "sendAmount": 100000, "receiveAmount": 100},
        ]}, 5)
    transfer = record("transfer", "transfers/calculate", {
        "transferId": str(UUID(int=6)), "userId": str(UUID(int=7)), "feeType": "TRANSFER_FEE",
        "currency": "CAD", "amount": 100, "transferMethod": "BANK_TRANSFER"}, 8)
    pending = Path("/receipts/pending")
    pending.write_text(json.dumps({"pair": pair, "transfer": transfer}))
    pending.replace("/receipts/history.json")
    # The suite stops on the first container exit. Stay idle until it tears down this project.
    time.sleep(600)
