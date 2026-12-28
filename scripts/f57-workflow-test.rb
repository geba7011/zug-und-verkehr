require 'yaml'
require 'minitest/autorun'
class WorkflowSafety < Minitest::Test
  def test_exact_workflow
    w = YAML.safe_load_file('.github/workflows/f57-runtime-selftest.yml')
    trigger = w['on'] || w[true]
    assert_equal ['workflow_dispatch'], trigger.keys
    assert_equal ['confirmation'], trigger['workflow_dispatch']['inputs'].keys
    assert_equal({'contents'=>'read'}, w['permissions'])
    assert_equal({'group'=>'staged-worker-upload','cancel-in-progress'=>false}, w['concurrency'])
    assert_equal ['runtime'], w['jobs'].keys
    j = w['jobs']['runtime']
    assert_equal "github.ref == 'refs/heads/main' && inputs.confirmation == 'TEST-F57-DEV6-NO-UPSTREAM'", j['if']
    assert_equal 'staged-worker-upload', j['environment']
    assert_equal 5, j['timeout-minutes']
    s = j['steps']
    assert_equal 6, s.size
    s.first(2).each do |step|
      assert_equal 'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683', step['uses']
      assert_equal false, step['with']['persist-credentials']
      refute step.key?('env')
    end
    assert_equal '86c18dad521549c5b9bead17de443fce127881fb', s[1]['with']['ref']
    assert_equal 'release-source', s[1]['with']['path']
    assert_includes s[2]['run'], 'e40c2438ffdaf4389bf125f4f6fe95354177c6de'
    assert_includes s[2]['run'], 'sudo unshare --net -- python3 scripts/f57-runtime-selftest-test.py'
    refute s[2].key?('env')
    assert_equal 'before', s[3]['id']
    assert_equal "always() && steps.before.outcome == 'success'", s[5]['if']
    cf = {'CLOUDFLARE_API_TOKEN'=>'${{ secrets.CLOUDFLARE_API_TOKEN }}','CLOUDFLARE_ACCOUNT_ID'=>'${{ secrets.CLOUDFLARE_ACCOUNT_ID }}'}
    assert_equal cf, s[3]['env']
    assert_equal cf, s[5]['env']
    assert_equal({'PREVIEW_AUTH_USER'=>'${{ secrets.PREVIEW_AUTH_USER }}','PREVIEW_AUTH_PASSWORD'=>'${{ secrets.PREVIEW_AUTH_PASSWORD }}'}, s[4]['env'])
    assert_equal 'python3 scripts/f57-runtime-selftest.py', s[4]['run']
    [s[3],s[5]].each do |step|
      assert_includes step['run'], 'python3 scripts/f30-guard.py'
      assert_includes step['run'], 'ae0aa552-7308-494c-97c9-9b20de96505f'
      assert_includes step['run'], 'set -euo pipefail'
    end
    assert_includes s[5]['run'], 'cmp "$RUNNER_TEMP/f57-before" "$RUNNER_TEMP/f57-after"'
    refute_match(/wrangler|curl|versions upload|\bdeploy\b/, s.map { |step| step['run'] }.compact.join("\n"))
  end
end
