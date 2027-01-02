import { defineConfig } from "orval";
const input = "./lib/api-spec/openapi.yaml";
export default defineConfig({
  client: {
    input,
    output: {
      mode: "single",
      target: "./lib/api-client-react/src/generated.ts",
      client: "react-query",
      httpClient: "fetch",
      override: {
        mutator: {
          path: "./lib/api-client-react/src/http.ts",
          name: "request",
        },
        fetch: { includeHttpResponseReturnType: false },
      },
    },
  },
  validation: {
    input,
    output: {
      mode: "single",
      target: "./lib/api-zod/src/generated.ts",
      client: "zod",
      override: {
        zod: {
          strict: { body: true, param: true },
          generate: { response: false },
        },
      },
    },
  },
});
