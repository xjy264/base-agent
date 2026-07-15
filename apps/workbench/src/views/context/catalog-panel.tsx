import type { SkillSummary, ToolDefinition } from '../../runtime-types';

export function CatalogPanel(props: {
  loading: boolean;
  error?: string;
  tools: ToolDefinition[];
  skills: SkillSummary[];
}) {
  return (
    <aside className="catalogPanel">
      <div className="catalogHeader">
        <div>
          <strong>Capabilities</strong>
          <span>
            {props.tools.length} tools · {props.skills.length} skills
          </span>
        </div>
      </div>
      {props.error ? <p className="errorText">{props.error}</p> : null}
      {props.loading ? (
        <p className="muted">Loading...</p>
      ) : (
        <>
          <section>
            <h2>Tools</h2>
            <div className="catalogList">
              {props.tools.map((tool) => (
                <details className="catalogItem" key={tool.name}>
                  <summary>
                    <strong>{tool.name}</strong>
                    <code>{tool.readOnly ? 'read' : 'write'}</code>
                  </summary>
                  <p>{tool.description}</p>
                  <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
                  {tool.requiredApprovals.length > 0 ? (
                    <small>
                      Approvals: {tool.requiredApprovals.join(', ')}
                    </small>
                  ) : null}
                </details>
              ))}
            </div>
          </section>
          <section>
            <h2>Skills</h2>
            <div className="catalogList">
              {props.skills.map((skill) => (
                <div className="catalogItem" key={skill.name}>
                  <strong>{skill.name}</strong>
                  <p>{skill.description}</p>
                  {skill.path ? <code>{skill.path}</code> : null}
                  {skill.digest ? (
                    <code>{skill.digest.slice(0, 12)}</code>
                  ) : null}
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </aside>
  );
}
