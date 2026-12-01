import { actionHeaders } from "../../lib/actions";

/** Maps shareable pool links to their Action API so they unfurl as Blinks. */
export function GET() {
  return Response.json(
    { rules: [{ pathPattern: "/pool/*", apiPath: "/api/actions/pool/*" }, { pathPattern: "/api/actions/**", apiPath: "/api/actions/**" }] },
    { headers: actionHeaders() },
  );
}
export const OPTIONS = GET;
