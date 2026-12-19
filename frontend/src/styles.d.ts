// O CSS entra pelo Vite (import './styles/index.css' em main.tsx). Desde o TypeScript 6, uma
// importação só pelo efeito precisa de uma declaração (noUncheckedSideEffectImports); sem esta, o
// "npm run typecheck" parava com o erro TS2882.
declare module '*.css' {}
