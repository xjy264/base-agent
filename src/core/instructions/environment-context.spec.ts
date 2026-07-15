import { createEnvironmentContextItem } from './environment-context';
import { resolveLocalBridgeBaseUrl } from '../session/local-bridge-config';

describe('environment context', () => {
  const originalBridgeEnv = process.env.LOV_LOCAL_BRIDGE_BASE_URL;

  afterEach(() => {
    if (originalBridgeEnv === undefined) {
      delete process.env.LOV_LOCAL_BRIDGE_BASE_URL;
    } else {
      process.env.LOV_LOCAL_BRIDGE_BASE_URL = originalBridgeEnv;
    }
  });

  it('resolves the default local bridge base url', () => {
    delete process.env.LOV_LOCAL_BRIDGE_BASE_URL;
    expect(resolveLocalBridgeBaseUrl()).toBe('http://127.0.0.1:4317');
  });

  it('resolves the configured local bridge base url', () => {
    process.env.LOV_LOCAL_BRIDGE_BASE_URL = 'http://127.0.0.1:3939/';
    expect(resolveLocalBridgeBaseUrl()).toBe('http://127.0.0.1:3939');
  });

  it('renders codex-like environment_context as a model-visible user item', () => {
    const item = createEnvironmentContextItem({
      cwd: '/tmp/base-agent-project/boards/sensor',
      projectPath: '/tmp/base-agent-project/boards/sensor',
      bridgeBaseUrl: 'http://127.0.0.1:4317',
      approvalPolicy: 'on-request',
      approvedGateKeys: ['write_workspace_file'],
    });

    expect(item).toEqual({
      type: 'message',
      role: 'user',
      content: [
        '<environment_context>',
        '  <cwd>/tmp/base-agent-project/boards/sensor</cwd>',
        '  <project_path>/tmp/base-agent-project/boards/sensor</project_path>',
        '  <bridge_base_url>http://127.0.0.1:4317</bridge_base_url>',
        '  <approval_policy>on-request</approval_policy>',
        '  <approved_gate_keys>write_workspace_file</approved_gate_keys>',
        '</environment_context>',
      ].join('\n'),
    });
  });

  it('omits approved_gate_keys when no approvals are active', () => {
    const item = createEnvironmentContextItem({
      cwd: '/workspace',
      projectPath: '/workspace',
      bridgeBaseUrl: 'http://127.0.0.1:4317',
      approvalPolicy: 'never',
      approvedGateKeys: [],
    });

    if (item.type !== 'message') {
      throw new Error('Expected environment context message item.');
    }
    expect(item.content).toContain('<approval_policy>never</approval_policy>');
    expect(item.content).not.toContain('approved_gate_keys');
  });
});
