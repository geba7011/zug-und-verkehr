import importlib.util
import pathlib
import unittest
import socket
import io
import contextlib
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location("selftest", pathlib.Path(__file__).with_name("f57-runtime-selftest.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Safety(unittest.TestCase):
    def setUp(self):
        for name in ('connect', 'connect_ex', 'sendto'):
            p = patch.object(socket.socket, name, side_effect=AssertionError('offline network denied'))
            p.start()
            self.addCleanup(p.stop)
        p = patch.object(socket, 'getaddrinfo', side_effect=AssertionError('offline DNS denied'))
        p.start()
        self.addCleanup(p.stop)

    def test_fixed_cases(self):
        self.assertEqual(len(m.CASES), 7)
        self.assertEqual(m.HOST, "0a3487d4-zug-verkehr-api.77versichert-drehung.workers.dev")
        self.assertEqual([c[1] for c in m.CASES], ["GET","GET","GET","GET","POST","POST","GET"])
        self.assertEqual([c[2] for c in m.CASES], ["/health","/health","/diagnostics-f57",m.DIAG,m.DIAG,m.INVALID,"/app-f55"])
        self.assertEqual(m.INVALID, m.DIAG+"?date=INVALID&time=99:99&selftest=1")
        self.assertEqual([c[4] for c in m.CASES], [False]*5+[True,False])
    @patch.object(m.http.client, "HTTPSConnection")
    def test_reject_unknown(self, conn):
        with self.assertRaises(ValueError):
            m.request(("bad","GET","/rmv-test",True,False,200),"fake",m.Budget())
        conn.assert_not_called()
    @patch.object(m.http.client, "HTTPSConnection")
    def test_redirect_not_followed(self, conn):
        c = conn.return_value
        for status in (301,302,303,307,308):
            conn.reset_mock()
            c.getresponse.return_value.status = status
            with self.assertRaises(ValueError):
                m.request(m.CASES[0],"fake",m.Budget())
            conn.assert_called_once()
            c.request.assert_called_once()
            c.close.assert_called_once()
    @patch.object(m.http.client, "HTTPSConnection")
    def test_headers(self, conn):
        c = conn.return_value
        for case in m.CASES:
            c.reset_mock()
            r = c.getresponse.return_value
            r.status = case[-1]
            r.read.return_value = b""
            r.getheaders.return_value = []
            m.request(case,"fake",m.Budget())
            args, kw = c.request.call_args
            self.assertEqual(args,(case[1],case[2]))
            self.assertEqual("Authorization" in kw["headers"],case[3])
            self.assertEqual("X-RMV-Diagnostic" in kw["headers"],case[4])
            self.assertEqual("Origin" in kw["headers"],case[4])
    @patch.object(m.http.client, "HTTPSConnection")
    def test_eighth_connection_denied(self, conn):
        budget = m.Budget()
        c = conn.return_value
        c.getresponse.return_value.status = 401
        c.getresponse.return_value.read.return_value = b""
        c.getresponse.return_value.getheaders.return_value = []
        for _ in range(7):
            m.request(m.CASES[0], "fake", budget)
        with self.assertRaises(ValueError):
            m.request(m.CASES[0], "fake", budget)
        self.assertEqual(conn.call_count, 7)
        self.assertEqual(budget.attempts, 7)

    @patch.object(m.http.client, "HTTPSConnection")
    def test_transport_failures(self, conn):
        c = conn.return_value
        for error in (TimeoutError("fake-secret"), ConnectionResetError("fake-secret")):
            conn.reset_mock()
            c.request.side_effect = error
            with self.assertRaises(type(error)):
                m.request(m.CASES[0], "fake", m.Budget())
            c.close.assert_called_once()
            conn.assert_called_once()
        c.request.side_effect = None
        c.getresponse.return_value.status = 401
        c.getresponse.return_value.read.return_value = b"x" * (m.LIMIT + 1)
        with self.assertRaises(ValueError):
            m.request(m.CASES[0], "fake", m.Budget())

    def test_network_denied(self):
        with socket.socket() as sock:
            with self.assertRaisesRegex(AssertionError, "offline network denied"):
                sock.connect(("127.0.0.1", 9))
        with self.assertRaisesRegex(AssertionError, "offline DNS denied"):
            socket.getaddrinfo("offline.invalid", 443)

    def test_failure_logs_redacted(self):
        output = io.StringIO()
        with contextlib.redirect_stdout(output):
            self.assertEqual(m.run("fake-secret", MagicMock(side_effect=TimeoutError("fake-secret"))), 1)
        self.assertNotIn("fake-secret", output.getvalue())

    def test_stop_first_failure(self):
        transport = MagicMock(return_value=(500,{},b""))
        self.assertEqual(m.run("fake",transport),1)
        transport.assert_called_once()
    def test_success_and_headers(self):
        common={"cache-control":"no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","content-security-policy":"default-src 'none'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'","www-authenticate":"Basic realm=test"}
        bodies=[b"Preview access denied",b'{"status":"online","service":"zug-verkehr-api","backendRelease":"0.7.7","version":"0.7.4"}',b'<title>RMV Diagnose F57.10</title><button id="run"></button><pre id="result">',b'{"code":"DIAGNOSTIC_REQUEST_DENIED"}',b'{"code":"DIAGNOSTIC_REQUEST_DENIED"}',b'{"code":"INVALID_INPUT"}',b'const APP_VERSION = "0.9.6-dev6";']
        results=[(c[-1],common.copy(),b) for c,b in zip(m.CASES,bodies)]
        transport=MagicMock(side_effect=results)
        self.assertEqual(m.run("fake",transport),0)
        self.assertEqual(transport.call_count,7)
        results[-1][1].pop("content-security-policy")
        self.assertEqual(m.run("fake",MagicMock(side_effect=results)),1)

if __name__ == "__main__":
    unittest.main()
