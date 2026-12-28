import importlib.util
import pathlib
import unittest
from unittest.mock import patch, MagicMock

spec = importlib.util.spec_from_file_location("selftest", pathlib.Path(__file__).with_name("f57-runtime-selftest.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class Safety(unittest.TestCase):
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
            m.request(("bad","GET","/rmv-test",True,False,200),"fake")
        conn.assert_not_called()
    @patch.object(m.http.client, "HTTPSConnection")
    def test_redirect_not_followed(self, conn):
        c = conn.return_value
        c.getresponse.return_value.status = 302
        with self.assertRaises(ValueError):
            m.request(m.CASES[0],"fake")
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
            m.request(case,"fake")
            args, kw = c.request.call_args
            self.assertEqual(args,(case[1],case[2]))
            self.assertEqual("Authorization" in kw["headers"],case[3])
            self.assertEqual("X-RMV-Diagnostic" in kw["headers"],case[4])
            self.assertEqual("Origin" in kw["headers"],case[4])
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
