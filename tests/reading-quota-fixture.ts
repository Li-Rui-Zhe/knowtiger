process.env.READING_DB = ":memory:";
export function mockQuota(input: RequestInfo | URL) {
  const url = new URL(String(input));
  if (url.pathname === "/api/v1/quota")
    return Response.json({ Code: 0, Data: [{ APIID: url.searchParams.get("APIIDs"), RemainingQuota: 100 }] });
}
