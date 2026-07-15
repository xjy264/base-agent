import type { MouseEvent } from 'react';
import type { AgentSummary } from '../runtime-types';

export function AgentHome(props: {
  agents: AgentSummary[];
  loading: boolean;
  error?: string;
  showBack?: boolean;
  onBack?: () => void;
  onOpenAgent: (agentId: string) => void;
}) {
  return (
    <main className="agentHome">
      <header className="homeHeader">
        <strong>Base Agent</strong>
        <span>Choose an Agent workspace</span>
      </header>
      {props.error ? <p className="errorText">{props.error}</p> : null}
      {props.showBack ? (
        <a
          className="backLink"
          href="/"
          onClick={(event) =>
            handleAgentNavigationClick(event, () => props.onBack?.())
          }
        >
          ← Back to Agents
        </a>
      ) : null}
      {props.loading ? <p className="muted">Loading Agents...</p> : null}
      <section className="agentGrid" aria-label="Agents">
        {props.agents.map((agent) => (
          <a
            className="agentCard"
            href={`/agents/${encodeURIComponent(agent.id)}`}
            key={agent.id}
            onClick={(event: MouseEvent<HTMLAnchorElement>) =>
              handleAgentNavigationClick(event, () =>
                props.onOpenAgent(agent.id),
              )
            }
          >
            <h1>{agent.name}</h1>
            <p>{agent.description}</p>
            <span>
              {agent.skillCount} skills · {agent.toolCount} tools
            </span>
          </a>
        ))}
      </section>
    </main>
  );
}

export function handleAgentNavigationClick(
  event: {
    button: number;
    altKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    shiftKey: boolean;
    preventDefault: () => void;
  },
  navigate: () => void,
): void {
  if (!shouldInterceptAgentNavigation(event)) return;
  event.preventDefault();
  navigate();
}

export function shouldInterceptAgentNavigation(event: {
  button: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}): boolean {
  return (
    event.button === 0 &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey
  );
}
