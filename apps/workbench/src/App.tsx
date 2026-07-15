import {
  FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type {
  AgentSummary,
  ResponseItem,
  SessionSummary,
  SkillSummary,
  ToolDefinition,
} from './runtime-types';
import { AgentHome } from './views/agent-home';
import { AgentWorkspace } from './views/agent-workspace';
import { createRuntimeClient } from './workbench-api';
import {
  createAgentRequestGuard,
  createLatestRequestGuard,
  readWorkbenchRoute,
  type AgentRequestToken,
  type WorkbenchRoute,
} from './workbench-navigation';

const client = createRuntimeClient();

export function App() {
  const [agents, setAgents] = useState<AgentSummary[]>([]);
  const [loadingAgents, setLoadingAgents] = useState(true);
  const [route, setRoute] = useState<WorkbenchRoute>(() =>
    readWorkbenchRoute(window.location.pathname),
  );
  const routeAgentId = route.kind === 'agent' ? route.agentId : undefined;
  const requestGuard = useRef(createAgentRequestGuard(routeAgentId));
  const sessionSelectionGuard = useRef(createLatestRequestGuard());
  const [tools, setTools] = useState<ToolDefinition[]>([]);
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [sessionId, setSessionId] = useState<string>();
  const [history, setHistory] = useState<ResponseItem[]>([]);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [error, setError] = useState<string>();
  const activeAgent = useMemo(
    () => agents.find((agent) => agent.id === routeAgentId),
    [agents, routeAgentId],
  );

  const applyRoute = useCallback((nextRoute: WorkbenchRoute) => {
    const nextAgentId =
      nextRoute.kind === 'agent' ? nextRoute.agentId : undefined;
    requestGuard.current.switchTo(nextAgentId);
    sessionSelectionGuard.current.invalidate();
    setRoute(nextRoute);
    setSessionId(undefined);
    setHistory([]);
    setTools([]);
    setSkills([]);
    setSessions([]);
    setPrompt('');
    setBusy(false);
    setLoadingWorkspace(false);
    setError(undefined);
  }, []);

  useEffect(() => {
    void client
      .fetchAgents()
      .then((response) => setAgents(response.agents))
      .catch((caught) => setError(errorMessage(caught)))
      .finally(() => setLoadingAgents(false));
  }, []);

  useEffect(() => {
    const onPopState = () =>
      applyRoute(readWorkbenchRoute(window.location.pathname));
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [applyRoute]);

  useEffect(() => {
    if (routeAgentId === undefined || loadingAgents) return;
    if (activeAgent === undefined) {
      setError(`Unknown agent ${routeAgentId}.`);
      return;
    }
    const request = requestGuard.current.capture();
    if (request.agentId !== routeAgentId) return;
    let cancelled = false;
    setError(undefined);
    setLoadingWorkspace(true);
    setTools([]);
    setSkills([]);
    setSessions([]);
    setSessionId(undefined);
    setHistory([]);
    Promise.all([
      client.fetchTools(routeAgentId),
      client.fetchSkills(routeAgentId),
      client.fetchSessions(routeAgentId),
    ])
      .then(([toolResponse, skillResponse, sessionResponse]) => {
        if (cancelled || !requestGuard.current.isCurrent(request)) return;
        setTools(toolResponse.tools);
        setSkills(skillResponse.skills);
        setSessions(sessionResponse.sessions);
      })
      .catch((caught) => {
        if (!cancelled && requestGuard.current.isCurrent(request)) {
          setError(errorMessage(caught));
        }
      })
      .finally(() => {
        if (!cancelled && requestGuard.current.isCurrent(request)) {
          setLoadingWorkspace(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeAgent, loadingAgents, routeAgentId]);

  function navigate(agentId?: string) {
    const nextRoute: WorkbenchRoute =
      agentId === undefined ? { kind: 'home' } : { kind: 'agent', agentId };
    const path =
      agentId === undefined ? '/' : `/agents/${encodeURIComponent(agentId)}`;
    window.history.pushState({}, '', path);
    applyRoute(nextRoute);
  }

  async function refreshSessions(agentId: string, request: AgentRequestToken) {
    if (request.agentId !== agentId) return;
    const response = await client.fetchSessions(agentId);
    if (!requestGuard.current.isCurrent(request)) return;
    setSessions(response.sessions);
  }

  async function openSession(agentId: string, summary: SessionSummary) {
    const request = requestGuard.current.capture();
    const openRequest = sessionSelectionGuard.current.start();
    if (request.agentId !== agentId) return;
    try {
      setError(undefined);
      const response = await client.fetchSessionEvents(
        agentId,
        summary.sessionId,
      );
      if (
        !requestGuard.current.isCurrent(request) ||
        !sessionSelectionGuard.current.isCurrent(openRequest)
      ) {
        return;
      }
      setSessionId(response.sessionId);
      setHistory(response.transcriptHistory ?? response.history);
    } catch (caught) {
      if (
        requestGuard.current.isCurrent(request) &&
        sessionSelectionGuard.current.isCurrent(openRequest)
      ) {
        setError(errorMessage(caught));
      }
    }
  }

  async function submit(agentId: string, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const request = requestGuard.current.capture();
    const selectionRequest = sessionSelectionGuard.current.capture();
    const message = prompt.trim();
    if (!message || busy || request.agentId !== agentId) return;
    setBusy(true);
    setError(undefined);
    setPrompt('');
    try {
      const nextSessionId = await client.streamTurn(agentId, {
        request: { message, ...(sessionId ? { sessionId } : {}) },
      });
      if (!requestGuard.current.isCurrent(request)) return;
      if (sessionSelectionGuard.current.isCurrent(selectionRequest)) {
        const response = await client.fetchSessionEvents(
          agentId,
          nextSessionId,
        );
        if (
          requestGuard.current.isCurrent(request) &&
          sessionSelectionGuard.current.isCurrent(selectionRequest)
        ) {
          setSessionId(nextSessionId);
          setHistory(response.transcriptHistory ?? response.history);
        }
      }
      await refreshSessions(agentId, request);
    } catch (caught) {
      if (
        requestGuard.current.isCurrent(request) &&
        sessionSelectionGuard.current.isCurrent(selectionRequest)
      ) {
        setError(errorMessage(caught));
      }
    } finally {
      if (requestGuard.current.isCurrent(request)) setBusy(false);
    }
  }

  if (route.kind === 'home') {
    return (
      <AgentHome
        agents={agents}
        loading={loadingAgents}
        error={error}
        onOpenAgent={(agentId) => navigate(agentId)}
      />
    );
  }

  if (route.kind === 'invalid') {
    return (
      <AgentHome
        agents={[]}
        loading={loadingAgents}
        error={loadingAgents ? undefined : `Unknown route ${route.pathname}.`}
        showBack={!loadingAgents}
        onBack={() => navigate()}
        onOpenAgent={(agentId) => navigate(agentId)}
      />
    );
  }

  if (activeAgent === undefined) {
    return (
      <AgentHome
        agents={[]}
        loading={loadingAgents}
        error={
          loadingAgents
            ? undefined
            : (error ?? `Unknown agent ${routeAgentId}.`)
        }
        showBack={!loadingAgents}
        onBack={() => navigate()}
        onOpenAgent={(agentId) => navigate(agentId)}
      />
    );
  }

  return (
    <AgentWorkspace
      agent={activeAgent}
      sessions={sessions}
      sessionId={sessionId}
      history={history}
      prompt={prompt}
      busy={busy}
      loading={loadingWorkspace}
      error={error}
      tools={tools}
      skills={skills}
      onBack={() => navigate()}
      onNewSession={() => {
        sessionSelectionGuard.current.invalidate();
        setSessionId(undefined);
        setHistory([]);
      }}
      onOpenSession={(summary) => void openSession(activeAgent.id, summary)}
      onPromptChange={setPrompt}
      onSubmit={(event) => void submit(activeAgent.id, event)}
    />
  );
}

function errorMessage(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}
