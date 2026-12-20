import { gatewayStatus } from "../lib/gateway.js";

export function GET() {
  return Response.json(gatewayStatus(), {
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
