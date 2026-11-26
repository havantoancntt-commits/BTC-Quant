import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldCheck, X } from 'lucide-react';
import type { ExchangeConnectorStatus, ExchangeId } from '../engine/types';

interface TradingModeModalProps {
  open: boolean;
  onClose: () => void;
  activeExchangeId: ExchangeId;
  connector?: ExchangeConnectorStatus | null;
  liveTradingAllowedByEnv: boolean;
  emergencyStopActive: boolean;
  onConfirmLive: () => void;
  onSwitchToPaper: () => void;
  onOpenExchangeConfig: () => void;
}

export function TradingModeModal({
  open,
  onClose,
  activeExchangeId,
  connector,
  liveTradingAllowedByEnv,
  emergencyStopActive,
  onConfirmLive,
  onSwitchToPaper,
  onOpenExchangeConfig,
}: TradingModeModalProps) {
  const [acknowledgedRisk, setAcknowledgedRisk] = useState(false);

  useEffect(() => {
    if (!open) {
      setAcknowledgedRisk(false);
      return;
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  useEffect(() => {
    setAcknowledgedRisk(false);
  }, [activeExchangeId]);

  if (!open) return null;

  const credsReady = Boolean(connector?.liveConfigured);
  const canEnableLive = liveTradingAllowedByEnv && credsReady && !emergencyStopActive;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-gate-title"
      data-testid="live-mode-confirmation-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div className="w-full max-w-lg bg-[#0C121E] border border-white/15 rounded-xl shadow-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            {canEnableLive ? (
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5 text-rose-400 shrink-0" aria-hidden="true" />
            )}
            <h2 id="live-gate-title" className="font-display text-base font-bold text-slate-50">
              Kiểm tra An toàn trước khi bật Giao dịch Thật (LIVE)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/8 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-xs">
          <p className="text-slate-300 leading-relaxed">
            Chế độ <strong className="text-rose-300">LIVE</strong> gửi lệnh sử dụng tài sản thật trên sàn{' '}
            <strong className="text-amber-300">{connector?.name ?? activeExchangeId.toUpperCase()}</strong>.
            Hệ thống bắt buộc kiểm tra đồng thời 3 lớp khóa an toàn phía server trước khi mở khóa:
          </p>

          <div className="divide-y divide-white/8 border border-white/10 rounded-lg bg-[#070B12]">
            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {liveTradingAllowedByEnv ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className="text-slate-200">Biến môi trường ALLOW_LIVE_TRADING=true</span>
              </div>
              <span
                className={`font-mono font-semibold ${
                  liveTradingAllowedByEnv ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {liveTradingAllowedByEnv ? 'ENABLED' : 'LOCKED'}
              </span>
            </div>

            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {credsReady ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className="text-slate-200">
                  API Key &amp; Secret Live ({connector?.name ?? activeExchangeId}) trên server
                </span>
              </div>
              <span
                className={`font-mono font-semibold ${
                  credsReady ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {credsReady ? 'CONFIGURED' : 'ENV_MISSING'}
              </span>
            </div>

            <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {!emergencyStopActive ? (
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <Lock className="w-4 h-4 text-rose-400 shrink-0" />
                )}
                <span className="text-slate-200">Risk Guardian &amp; Stop-Loss Bracket bắt buộc</span>
              </div>
              <span
                className={`font-mono font-semibold ${
                  !emergencyStopActive ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {!emergencyStopActive ? 'ARMED' : 'KILL_SWITCH'}
              </span>
            </div>
          </div>

          {!canEnableLive ? (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-200 space-y-1.5">
              <p className="font-semibold">
                Không thể giao dịch tiền thật cho tới khi mở khóa ENV trên máy chủ.
              </p>
              <p className="text-[11px] text-rose-200/80 leading-relaxed">
                Để bảo mật tuyệt đối, API Key/Secret chỉ cấu hình trong file môi trường server (.env / Secrets) — không nhập khóa thô trên trình duyệt. Trong lúc chưa cấu hình Live Key, hãy dùng chế độ{' '}
                <strong className="text-amber-300">Mô phỏng Giá Thật (PAPER)</strong> để khớp lệnh mô phỏng theo giá thị trường thật 100%.
              </p>
            </div>
          ) : (
            <label className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledgedRisk}
                onChange={(e) => setAcknowledgedRisk(e.target.checked)}
                data-testid="confirm-live-risk-checkbox"
                className="mt-0.5 accent-amber-500"
              />
              <span className="leading-relaxed">
                Tôi xác nhận đã kiểm tra giới hạn Rủi ro tối đa, Stop-Loss tự động và chịu trách nhiệm khi bật chế độ{' '}
                <strong className="text-amber-300">LIVE</strong> bằng vốn thật.
              </span>
            </label>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 bg-[#080C14] flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenExchangeConfig();
            }}
            className="px-3.5 py-2 rounded-lg border border-white/12 text-xs font-medium text-slate-300 hover:text-white hover:bg-white/6 cursor-pointer"
          >
            Xem Cấu hình Sàn
          </button>

          <button
            type="button"
            onClick={() => {
              onSwitchToPaper();
              onClose();
            }}
            data-testid="modal-switch-paper-btn"
            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-semibold cursor-pointer"
          >
            Dùng Mô phỏng Giá Thật (PAPER)
          </button>

          {canEnableLive && (
            <button
              type="button"
              disabled={!acknowledgedRisk}
              onClick={() => {
                onConfirmLive();
                setAcknowledgedRisk(false);
                onClose();
              }}
              data-testid="modal-confirm-live-btn"
              className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-semibold cursor-pointer"
            >
              Mở khóa Giao dịch Thật (LIVE)
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
