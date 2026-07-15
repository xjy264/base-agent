import type { FormEvent } from 'react';
import type {
  AgentSummary,
  ResponseItem,
  SessionSummary,
  SkillSummary,
  ToolDefinition,
} from '../runtime-types';
import { CatalogPanel } from './context/catalog-panel';

export function AgentWorkspace(props: {
  agent: AgentSummary;
  sessions: SessionSummary[];
  sessionId?: string;
  history: ResponseItem[];
  prompt: string;
  busy: boolean;
  loading: boolean;
  error?: string;
  tools: ToolDefinition[];
  skills: SkillSummary[];
  onBack: () => void;
  onNewSession: () => void;
  onOpenSession: (session: SessionSummary) => void;
  onPromptChange: (prompt: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <main className="appShell">
      <header className="topBar">
        <div>
          <strong>{props.agent.name}</strong>
          <span>{props.agent.description}</span>
        </div>
        <button className="backButton" type="button" onClick={props.onBack}>
          ← Back to Agents
        </button>
      </header>
      <div className="bodyGrid">
        <aside className="sessionRail">
          <button className="primaryButton" onClick={props.onNewSession}>
            + New session
          </button>
          <h2>Sessions</h2>
          {props.sessions.map((session) => (
            <button
              className={
                session.sessionId === props.sessionId
                  ? 'sessionItem active'
                  : 'sessionItem'
              }
              key={session.sessionId}
              onClick={() => props.onOpenSession(session)}
            >
              <strong>{session.title || session.sessionId}</strong>
              <span>{session.status}</span>
            </button>
          ))}
        </aside>
        <section className="conversation">
          <div className="messages">
            {props.history.length === 0 ? (
              <div className="emptyState">
                <h1>{props.agent.name}</h1>
                <p>查看此 Agent 的 Skill 和 Tool，然后开始对话。</p>
              </div>
            ) : null}
            {props.history.map((item, index) => (
              <HistoryItem item={item} key={index} />
            ))}
          </div>
          {props.error ? <p className="errorText">{props.error}</p> : null}
          <form className="composer" onSubmit={props.onSubmit}>
            <textarea
              value={props.prompt}
              onChange={(event) => props.onPromptChange(event.target.value)}
              placeholder="输入任务..."
              rows={3}
            />
            <button
              className="primaryButton"
              disabled={props.busy || !props.prompt.trim()}
            >
              {props.busy ? 'Running...' : 'Send'}
            </button>
          </form>
        </section>
        <CatalogPanel
          loading={props.loading}
          tools={props.tools}
          skills={props.skills}
          error={props.error}
        />
      </div>
    </main>
  );
}

function HistoryItem({ item }: { item: ResponseItem }) {
  if (item.type === 'message') {
    if (item.role === 'system' || item.role === 'developer') return null;
    return (
      <article className={`message ${item.role}`}>
        <span>{item.role}</span>
        <p>{item.content}</p>
      </article>
    );
  }
  if (item.type === 'function_call') {
    return (
      <details className="toolEvent">
        <summary>Tool · {item.name}</summary>
        <pre>{JSON.stringify(item.arguments, null, 2)}</pre>
      </details>
    );
  }
  if (item.type === 'function_call_output') {
    return (
      <details className="toolEvent">
        <summary>
          Result · {item.name ?? item.callId} · {item.status ?? 'observed'}
        </summary>
        <pre>{item.output}</pre>
      </details>
    );
  }
  return null;
}
