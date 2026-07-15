import { NestFactory } from '@nestjs/core';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { AppModule } from './app-server/app.module';
import { resolveListenHost } from './app-server/listen-address';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, new FastifyAdapter());
  app.enableShutdownHooks();
  await app.listen(
    process.env.PORT === undefined ? 3000 : Number(process.env.PORT),
    resolveListenHost(),
  );
}

void bootstrap();
