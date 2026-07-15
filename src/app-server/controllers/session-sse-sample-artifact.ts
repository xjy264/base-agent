import { writeFileSync } from 'node:fs';

export function writeSseSampleArtifact(
  filePath: string,
  sample: { contentType: string; body: string },
): void {
  writeFileSync(
    filePath,
    [`content-type: ${sample.contentType}`, '', sample.body].join('\n'),
    'utf8',
  );
}
