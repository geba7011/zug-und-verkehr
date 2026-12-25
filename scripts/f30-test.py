import unittest, importlib.util, pathlib, copy
p = pathlib.Path(__file__).parent
spec = importlib.util.spec_from_file_location("guard", p / "f30-guard.py")
g = importlib.util.module_from_spec(spec)
spec.loader.exec_module(g)
class GuardTests(unittest.TestCase):
    def setUp(self):
        self.d = {"success":True,"result":{"deployments":[{"id":"12345678-1234-1234-1234-123456789abc","versions":[{"version_id":g.EXPECTED,"percentage":100}]}]}}
    def test_valid(self):
        self.assertEqual(g.verify(self.d),self.d["result"]["deployments"][0]["id"])
    def test_wrong_version(self):
        self.d["result"]["deployments"][0]["versions"][0]["version_id"]="wrong"
        with self.assertRaises(ValueError): g.verify(self.d)
    def test_split(self):
        self.d["result"]["deployments"][0]["versions"].append({"version_id":"other","percentage":1})
        with self.assertRaises(ValueError): g.verify(self.d)
    def test_percentage(self):
        self.d["result"]["deployments"][0]["versions"][0]["percentage"]=99
        with self.assertRaises(ValueError): g.verify(self.d)
    def test_api_failure(self):
        self.d["success"]=False
        with self.assertRaises(ValueError): g.verify(self.d)
    def test_empty(self):
        self.d["result"]["deployments"]=[]
        with self.assertRaises(IndexError): g.verify(self.d)
    def test_invalid_deployment_id(self):
        self.d["result"]["deployments"][0]["id"]="invalid"
        with self.assertRaises(ValueError): g.verify(self.d)
    def test_missing_versions(self):
        del self.d["result"]["deployments"][0]["versions"]
        with self.assertRaises(KeyError): g.verify(self.d)
    def test_workflow(self):
        w=(p.parent/".github/workflows/staged-worker-upload.yml").read_text()
        self.assertIn("workflow_dispatch:",w)
        self.assertNotIn("  push:",w)
        self.assertNotIn("  pull_request:",w)
        self.assertIn("github.ref == 'refs/heads/main'",w)
        self.assertIn("npm ci --engine-strict --prefix release-tools",w)
        self.assertIn("e896fbde3a7bb05e7460152665ec4337b602beff7b1f1754ba958a642508333d",w)
        self.assertIn("sha256sum -c -",w)
        self.assertIn("git diff --exit-code -- release-tools/package-lock.json",w)
        self.assertLess(w.index("npm audit --prefix release-tools --audit-level=low"),w.index("CLOUDFLARE_API_TOKEN:"))
        self.assertIn("|| rc=$?",w)
        self.assertIn("exit \"$rc\"",w)
        self.assertEqual(w.count("versions upload --name"),1)
        self.assertNotIn("versions deploy",w)
        self.assertEqual(w.count('python3 "$RUNNER_TEMP/f30-guard.py"'),2)
        self.assertIn('cmp "$RUNNER_TEMP/f30-before" "$RUNNER_TEMP/f30-after"',w)
if __name__=="__main__": unittest.main(verbosity=2)
