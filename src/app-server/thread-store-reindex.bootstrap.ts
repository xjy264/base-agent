import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreSessionStore } from '../core/session/session-store';
import { CoreThreadStore } from '../core/thread/thread-store';

@Injectable()
export class ThreadStoreReindexBootstrap implements OnModuleInit {
  constructor(
    private readonly sessions: CoreSessionStore,
    private readonly threadStore: CoreThreadStore,
  ) {}

  onModuleInit(): void {
    this.threadStore.reindexSessions(this.sessions.listSessions());
  }
}
