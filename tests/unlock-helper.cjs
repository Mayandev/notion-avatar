const ts = require('typescript');
const compiled = ts.transpileModule(
  require('fs').readFileSync('src/lib/unlock.ts', 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  },
).outputText;
new Function('require', 'exports', compiled)(require, exports);
