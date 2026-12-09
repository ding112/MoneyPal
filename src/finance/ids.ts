/** 64 位小写十六进制标识：bridge 生成的交易 id（退款预览的 refundId/purchaseId）与
 * 文件字节摘要（SHA-256、快照）共用同一形状。宿主校验、命令解析与恢复记录共用此校验，
 * 避免各处重复正则；bridge.py 对同一规则有自己的实现（不同语言，不与本文件耦合）。 */
export const HEX64_PATTERN = /^[0-9a-f]{64}$/u;

export function isHex64(value: unknown): value is string {
  return typeof value === "string" && HEX64_PATTERN.test(value);
}
