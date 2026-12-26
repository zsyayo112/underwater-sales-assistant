// 和后端约好的几个名字。这里只借它们的类型，不直接 import 值：
// 值和数据校验写在同一个文件里，一 import 就会把整个校验库也发给浏览器（压缩后 33 KB）。
// 后端要是改了名字，这里的类型对不上，tsc 会报错，不会悄悄用错。
import type { PROJECT_HEADER as ProjectHeader, VISITOR_HEADER as VisitorHeader } from "@/src/shared/api";
import type { PRODUCT_ID as Product } from "@/src/shared/types";

/** 访客编号放在哪个请求头里 */
export const VISITOR_HEADER: typeof VisitorHeader = "x-visitor";
/** 现在开着哪个项目，放在哪个请求头里 */
export const PROJECT_HEADER: typeof ProjectHeader = "x-project";
/** 依据出自公司和产品说明时，materialId 写的是它 */
export const PRODUCT_ID: typeof Product = "product";
