import { route } from "@/src/server/http";
import { mustHaveProject } from "@/src/server/projects";
import { startRun } from "@/src/server/runs";
import { StartRun } from "@/src/shared/api";

export const POST = route(async ({ visitor, body }) => startRun(visitor, mustHaveProject(visitor, (await body(StartRun)).projectId)));
