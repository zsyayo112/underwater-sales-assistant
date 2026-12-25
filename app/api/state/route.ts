import { route } from "@/src/server/http";
import { pageState } from "@/src/server/state";

export const GET = route(({ visitor, request }) => pageState(visitor, request.nextUrl.searchParams.get("project")));
