import http from "k6/http";
import { check, sleep } from "k6";
const optionsByName = {
  normal: [100, "10m"],
  peak: [500, "60s"],
  soak: [50, "30m"],
};
const [vus, duration] = optionsByName[__ENV.PROFILE || "normal"];
if (!__ENV.LOAD_TOKEN) throw new Error("Use the temporary load-host token");
export const options = {
  vus,
  duration,
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{method:GET}": ["p(95)<400"],
    "http_req_duration{method:POST}": ["p(95)<800"],
  },
};
export default function () {
  const method = (__VU + __ITER) % 5 === 0 ? "POST" : "GET";
  const res = http.request(method, "http://127.0.0.1:4132/test", null, {
    headers: {
      Authorization: "Bearer " + __ENV.LOAD_TOKEN,
      "X-Fixture": String(__VU),
    },
    timeout: "15s",
  });
  check(res, { "operation completed": (r) => r.status === 204 });
  sleep(1);
}
