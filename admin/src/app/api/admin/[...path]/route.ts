import { NextRequest, NextResponse } from "next/server";
import { AdminAuthError, requireAdminApi } from "@/lib/admin/auth";
import { AdminMutationError, executeAdminMutation, permissionForMutation } from "@/lib/admin/mutations";
import { SupabaseAdminError } from "@/lib/admin/rest";
import { readLimitedJson, RequestBodyError } from "@/lib/admin/request-body";

type RouteContext = { params: Promise<{ path: string[] }> };

function json(data: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store, private", Pragma: "no-cache" },
  });
}

export async function POST(request: NextRequest, context: RouteContext): Promise<NextResponse> {
  try {
    const { path } = await context.params;
    if (path.length > 4 || path.some((part) => !/^[a-z0-9-]+$/i.test(part))) {
      return json({ error: "Administrator action was not found." }, 404);
    }
    const requirement = permissionForMutation(path);
    if (!requirement) return json({ error: "Administrator action was not found." }, 404);
    const admin = await requireAdminApi(request, requirement.permission, requirement.sensitive);
    const body = await readLimitedJson(request, 64 * 1024);
    const requestId = request.headers.get("x-request-id")?.match(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    )?.[0] ?? crypto.randomUUID();
    const message = await executeAdminMutation(admin, path, body, requestId);
    return json({ status: "succeeded", message });
  } catch (error) {
    if (error instanceof RequestBodyError) return json({ error: error.message }, error.status);
    if (error instanceof AdminAuthError) return json({ error: error.message }, error.status);
    if (error instanceof AdminMutationError || error instanceof SupabaseAdminError) {
      return json({ error: error.message }, error.status);
    }
    return json({ error: "The administrator action could not be completed." }, 503);
  }
}
