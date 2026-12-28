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
        upload=w.split("  upload:\n",1)[1]
        self.assertLess(upload.index("npm audit --prefix release-tools --audit-level=low"),upload.index("CLOUDFLARE_API_TOKEN:"))
        self.assertIn("|| rc=$?",w)
        self.assertIn("exit \"$rc\"",w)
        self.assertEqual(w.count("versions upload --name"),1)
        self.assertNotIn("versions deploy",w)
        self.assertEqual(w.count('python3 "$RUNNER_TEMP/f30-guard.py"'),2)
        self.assertIn('cmp "$RUNNER_TEMP/f30-before" "$RUNNER_TEMP/f30-after"',w)
    def test_preflight_is_read_only(self):
        w=(p.parent/".github/workflows/staged-worker-upload.yml").read_text()
        pre=w.split("  preflight:\n",1)[1].split("  upload:\n",1)[0]
        self.assertIn("default: preflight",w)
        self.assertIn("inputs.mode == 'preflight'",pre)
        self.assertIn("run: python3 scripts/f30-guard.py",pre)
        self.assertNotIn("wrangler",pre)
        self.assertNotIn("PREVIEW_AUTH_PASSWORD",pre)
        self.assertIn("github.ref == 'refs/heads/main' && inputs.mode == 'upload' && inputs.confirmation == 'UPLOAD-F59-DEV8-NO-DEPLOY'",w)
    def test_f57_dev6_source_pins(self):
        w=(p.parent/".github/workflows/staged-worker-upload.yml").read_text()
        self.assertEqual(w.count("0c5112a459fa2b16eb9935657f3900f5daf8cb85"),2)
        self.assertIn('test "$(git hash-object worker/worker.js)" = 19f19feda9569d55cae3beaec968f455e793f4f3',w)
        self.assertNotIn("UPLOAD-0.9.4-FINAL-NO-DEPLOY",w)
        self.assertNotIn("UPLOAD-F54-DEV2-NO-DEPLOY",w)
        self.assertNotIn("UPLOAD-F55-DEV2-NO-DEPLOY",w)
        self.assertNotIn("b21224812960b4f5b1aea5b5ff3a2901584d5595",w)
        self.assertEqual(w.count("UPLOAD-F59-DEV8-NO-DEPLOY"),2)
        self.assertNotIn("UPLOAD-F56-DEV4-NO-DEPLOY",w)
        self.assertNotIn("31bfd4424b7fbf159a354bcd2fd327b0f32c3285",w)
        self.assertNotIn("6089adf5a665ef7e32be1f56591e3bce3837784d",w)
        self.assertNotIn("UPLOAD-F57-DEV5-NO-DEPLOY",w)
        self.assertNotIn("cbdfcafdbc63e941e797fae332cad9bdb7b2dfd9",w)
        self.assertNotIn("b1e47fe217721cd61bd1dc84ca9bd2a195a161cd",w)
        self.assertEqual(w.count("persist-credentials: false"),3)
        self.assertIn("environment: staged-worker-upload",w)
    def test_previous_production_rejected(self):
        self.assertEqual(g.EXPECTED,"a465a9bc-96f6-4280-9ac8-112306c2d694")
        self.d["result"]["deployments"][0]["versions"][0]["version_id"]="0e8c9a0d-8576-4ed5-b6f7-9c577bdf86fd"
        with self.assertRaises(ValueError): g.verify(self.d)
if __name__=="__main__": unittest.main(verbosity=2)
