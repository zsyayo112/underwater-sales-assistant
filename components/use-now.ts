"use client";
import { useEffect, useState } from "react";
import type { PageState } from "@/src/shared/api";
import { toMs } from "./time";

/** 没拨过时间时，页面开着也要往前走，不然"还有 1 小时"会一直不变 */
export function useNow(state: PageState | null): number {
  const [passed, setPassed] = useState(0);
  const base = state?.now;
  const isSet = state?.nowIsSet;
  useEffect(() => {
    setPassed(0);
    if (!base || isSet) return;
    const start = Date.now();
    const timer = setInterval(() => setPassed(Date.now() - start), 30_000);
    return () => clearInterval(timer);
  }, [base, isSet]);
  return base ? toMs(base) + (isSet ? 0 : passed) : 0;
}
