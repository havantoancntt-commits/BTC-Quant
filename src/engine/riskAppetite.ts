export type RiskAppetiteTier = 'CONSERVATIVE' | 'BALANCED' | 'GROWTH' | 'AGGRESSIVE';

export interface RiskAppetitePresetStop {
  id: RiskAppetiteTier;
  label: string;
  riskPerTradePct: number;
  summary: string;
}

export interface RiskAppetiteProfile {
  riskPerTradePct: number;
  intensityPct: number; // 0..100 normalized across [0.25%, 3.0%]
  tier: RiskAppetiteTier;
  tierLabel: string;
  tierDescription: string;
  scaleMultiplier: number; // Relative to 1.25% baseline
  riskUsdPerTrade: number;
  dailyStopBudgetTrades: number;
  maxDdStopBudgetTrades: number;
}

export const RISK_APPETITE_MIN_PCT = 0.25;
export const RISK_APPETITE_MAX_PCT = 3.0;
export const RISK_APPETITE_STEP_PCT = 0.05;
export const RISK_APPETITE_BASELINE_PCT = 1.25;

export const RISK_APPETITE_PRESET_STOPS: RiskAppetitePresetStop[] = [
  {
    id: 'CONSERVATIVE',
    label: 'Bảo thủ',
    riskPerTradePct: 0.5,
    summary: 'Phòng thủ tối đa · ưu tiên bảo toàn vốn',
  },
  {
    id: 'BALANCED',
    label: 'Chuẩn Quỹ',
    riskPerTradePct: 1.25,
    summary: 'Cân bằng Risk-Adjusted Sharpe & Drawdown',
  },
  {
    id: 'GROWTH',
    label: 'Tăng trưởng',
    riskPerTradePct: 2.0,
    summary: 'Nâng cỡ vị thế theo động lượng xu hướng',
  },
  {
    id: 'AGGRESSIVE',
    label: 'Tấn công',
    riskPerTradePct: 2.75,
    summary: 'Cường độ rủi ro cao · bám sát giới hạn ngày',
  },
];

export function clampRiskPerTradePct(rawValue: number): number {
  const safe = Number.isFinite(rawValue) ? rawValue : RISK_APPETITE_BASELINE_PCT;
  const clamped = Math.min(RISK_APPETITE_MAX_PCT, Math.max(RISK_APPETITE_MIN_PCT, safe));
  return Number((Math.round(clamped * 20) / 20).toFixed(2));
}

export function computeRiskAppetiteProfile(params: {
  riskPerTradePct: number;
  equity: number;
  maxDailyLossPct: number;
  maxDrawdownPct: number;
}): RiskAppetiteProfile {
  const pct = clampRiskPerTradePct(params.riskPerTradePct);
  const safeEquity = Number.isFinite(params.equity) && params.equity > 0 ? params.equity : 100_000;
  const safeDailyLoss =
    Number.isFinite(params.maxDailyLossPct) && params.maxDailyLossPct > 0
      ? params.maxDailyLossPct
      : 3.0;
  const safeMaxDd =
    Number.isFinite(params.maxDrawdownPct) && params.maxDrawdownPct > 0
      ? params.maxDrawdownPct
      : 12.0;

  const intensityPct = Math.max(
    0,
    Math.min(
      100,
      Math.round(
        ((pct - RISK_APPETITE_MIN_PCT) / (RISK_APPETITE_MAX_PCT - RISK_APPETITE_MIN_PCT)) * 100,
      ),
    ),
  );

  let tier: RiskAppetiteTier = 'BALANCED';
  let tierLabel = 'Cân bằng · Chuẩn Quỹ';
  let tierDescription =
    'Mức phân bổ rủi ro tiêu chuẩn giúp tối ưu Profit Factor và giữ chuỗi drawdown an toàn.';

  if (pct <= 0.75) {
    tier = 'CONSERVATIVE';
    tierLabel = 'Bảo thủ · Phòng thủ Vốn';
    tierDescription =
      'Giảm mạnh biến động đường vốn, chịu được chuỗi thua dài mà không chạm ngưỡng cắt mạch.';
  } else if (pct <= 1.5) {
    tier = 'BALANCED';
    tierLabel = 'Cân bằng · Chuẩn Quỹ';
    tierDescription =
      'Mức phân bổ rủi ro tiêu chuẩn giúp tối ưu Profit Factor và giữ chuỗi drawdown an toàn.';
  } else if (pct <= 2.25) {
    tier = 'GROWTH';
    tierLabel = 'Tăng trưởng · Chủ động';
    tierDescription =
      'Khuếch đại lợi nhuận trên các kèo đồng thuận cao; yêu cầu kiểm soát kỷ luật Stop-Loss chặt chẽ.';
  } else {
    tier = 'AGGRESSIVE';
    tierLabel = 'Tấn công · Cường độ Cao';
    tierDescription =
      'Phân bổ rủi ro cận trần; chỉ nên kích hoạt khi thị trường có xu hướng rõ ràng và HTF đồng pha.';
  }

  return {
    riskPerTradePct: pct,
    intensityPct,
    tier,
    tierLabel,
    tierDescription,
    scaleMultiplier: Number((pct / RISK_APPETITE_BASELINE_PCT).toFixed(2)),
    riskUsdPerTrade: Number(((safeEquity * pct) / 100).toFixed(2)),
    dailyStopBudgetTrades: Number((safeDailyLoss / pct).toFixed(1)),
    maxDdStopBudgetTrades: Number((safeMaxDd / pct).toFixed(1)),
  };
}
