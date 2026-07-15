const { mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { dirname, extname, join, relative } = require('node:path');
const ts = require('typescript');

function buildAgentAssets(sourceRoot, outputRoot) {
  mkdirSync(outputRoot, { recursive: true });
  for (const sourcePath of files(sourceRoot)) {
    const extension = extname(sourcePath);
    const name = sourcePath.endsWith('AGENT.md')
      ? sourcePath
      : sourcePath.endsWith('SKILL.md')
        ? sourcePath
        : extension === '.ts'
          ? `${sourcePath.slice(0, -3)}.js`
          : undefined;
    if (name === undefined) continue;

    const outputPath = join(outputRoot, relative(sourceRoot, name));
    mkdirSync(dirname(outputPath), { recursive: true });
    const source = readFileSync(sourcePath, 'utf8');
    if (extension === '.ts') {
      const result = ts.transpileModule(source, {
        fileName: sourcePath,
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2023,
          esModuleInterop: true,
        },
        reportDiagnostics: true,
      });
      const errors = (result.diagnostics ?? []).filter(
        (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
      );
      if (errors.length > 0) {
        throw new Error(
          ts.formatDiagnosticsWithColorAndContext(errors, {
            getCanonicalFileName: (file) => file,
            getCurrentDirectory: () => process.cwd(),
            getNewLine: () => '\n',
          }),
        );
      }
      writeFileSync(outputPath, result.outputText);
    } else {
      writeFileSync(outputPath, source);
    }
  }

  mkdirSync(join(outputRoot, 'shared', 'skills'), { recursive: true });
  mkdirSync(join(outputRoot, 'shared', 'tools'), { recursive: true });
}

function files(root) {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

if (require.main === module) {
  buildAgentAssets(
    join(process.cwd(), 'agents'),
    join(process.cwd(), 'dist', 'agents'),
  );
}

module.exports = { buildAgentAssets };
