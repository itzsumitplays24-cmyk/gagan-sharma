import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  ShieldCheck,
  X,
} from 'lucide-react';

interface EyeTestPaymentModalProps {
  open: boolean;
  onClose: () => void;
  onPaymentComplete: () => void;
}

const FIXED_AMOUNT_INR = 29;
const PAYEE_VPA = 'parasharji13@fam';
const UPI_PAYMENT_URI = `upi://pay?pa=${encodeURIComponent(PAYEE_VPA)}&pn=${encodeURIComponent(
  'EYEFY'
)}&am=${FIXED_AMOUNT_INR}&cu=INR&tn=${encodeURIComponent('EYEFY Online Eye Test')}`;

function isValidUpiTransactionId(rawId: string): boolean {
  const id = rawId.trim().toUpperCase();
  const matchesFormat = /^(?:[1-9]\d{11}|(?:T|FT|FAMP|UPI)\d{12,20})$/.test(id);
  if (!matchesFormat) return false;

  const digitsOnly = id.replace(/\D/g, '');
  if (digitsOnly.length < 12) return false;

  const uniqueDigits = new Set(digitsOnly.split(''));
  if (uniqueDigits.size < 4) return false;

  if (/(\d)\1{5,}/.test(digitsOnly)) return false;

  let ascRun = 1;
  let descRun = 1;
  for (let i = 1; i < digitsOnly.length; i++) {
    const prev = Number(digitsOnly[i - 1]);
    const curr = Number(digitsOnly[i]);
    ascRun = curr === (prev + 1) % 10 ? ascRun + 1 : 1;
    descRun = prev === (curr + 1) % 10 ? descRun + 1 : 1;
    if (ascRun >= 6 || descRun >= 6) return false;
  }

  return true;
}

export const EyeTestPaymentModal: React.FC<EyeTestPaymentModalProps> = ({
  open,
  onClose,
  onPaymentComplete,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [transactionId, setTransactionId] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  const [paymentConfirmed, setPaymentConfirmed] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(UPI_PAYMENT_URI, {
      width: 480,
      margin: 2,
      color: {
        dark: '#111111',
        light: '#FFFFFF',
      },
      errorCorrectionLevel: 'M',
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setIsVerifying(false);
    setPaymentConfirmed(false);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = transactionId.trim().toUpperCase();

    if (!cleaned || !isValidUpiTransactionId(cleaned)) {
      setErrorMsg('Invalid ID — enter a valid 12-digit UPI Transaction ID / UTR from your ₹29 payment.');
      return;
    }

    setErrorMsg(null);
    setIsVerifying(true);

    try {
      const response = await fetch('/api/eye-test/verify-payment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transactionId: cleaned }),
      });

      const payload = (await response.json().catch(() => ({}))) as {
        status?: string;
        error?: string;
      };

      if (!response.ok || payload.status !== 'verified') {
        setErrorMsg(
          payload.error ||
            'Invalid ID — enter a valid 12-digit UPI Transaction ID / UTR from your ₹29 payment.'
        );
        setIsVerifying(false);
        return;
      }

      setIsVerifying(false);
      setPaymentConfirmed(true);
      window.setTimeout(() => {
        setTransactionId('');
        onPaymentComplete();
      }, 350);
    } catch {
      setErrorMsg('Unable to verify Transaction ID right now. Please try again.');
      setIsVerifying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="eyefy-payment-title"
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[430px] bg-[#FAF6F0] text-[#111111] border border-[#D8CEC0] shadow-2xl overflow-hidden my-auto"
      >
        {/* Top Modal Header */}
        <div className="flex items-center justify-between px-5 py-4 bg-[#111111] text-white border-b border-white/10">
          <div>
            <p className="text-[10px] tracking-[0.2em] uppercase text-[#D6C2A0]">
              EYEFY Online Screening
            </p>
            <h2
              id="eyefy-payment-title"
              className="font-serif text-[18px] sm:text-[20px] font-normal tracking-wide text-white mt-0.5"
            >
              Pay ₹{FIXED_AMOUNT_INR} to Begin Test
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payment modal"
            className="p-1.5 text-white/75 hover:text-white border border-white/15 hover:border-white/35 transition-colors"
          >
            <X className="w-4 h-4" strokeWidth={1.6} />
          </button>
        </div>

        {/* Body */}
        <form
          onSubmit={handleSubmitPayment}
          noValidate
          className="p-5 sm:p-6 flex flex-col items-center text-center space-y-4"
        >
          <p className="text-[12px] leading-relaxed text-[#5C544B] max-w-xs">
            Scan the QR code using any UPI app. A fixed amount of{' '}
            <span className="font-semibold text-[#111111]">₹{FIXED_AMOUNT_INR}</span> will appear
            automatically.
          </p>

          {/* QR Code Frame */}
          <div className="w-full max-w-[228px] bg-white p-3 border border-[#D8CEC0] shadow-sm flex flex-col items-center">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`Scan QR code to pay fixed amount ₹${FIXED_AMOUNT_INR} for EYEFY Eye Test`}
                className="w-full h-auto aspect-square object-contain block"
              />
            ) : (
              <div className="w-full aspect-square flex items-center justify-center bg-[#FAF6F0]">
                <Loader2 className="w-6 h-6 animate-spin text-[#9F8354]" />
              </div>
            )}
            <div className="w-full border-t border-[#E5DBCF] mt-2.5 pt-2 flex items-center justify-between text-[11px]">
              <span className="tracking-[0.14em] uppercase text-[#777067]">Fixed Fee</span>
              <span className="font-semibold text-[#111111] tabular-nums">
                ₹{FIXED_AMOUNT_INR}.00
              </span>
            </div>
          </div>

          {/* Mandatory Transaction ID Input */}
          <div className="w-full text-left space-y-1.5">
            <label
              htmlFor="upi-ref-input"
              className="block text-[10px] tracking-[0.16em] uppercase text-[#5C544B] font-medium"
            >
              Transaction ID / UPI UTR Number <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="upi-ref-input"
              type="text"
              required
              autoComplete="off"
              value={transactionId}
              onChange={(e) => {
                setTransactionId(e.target.value);
                if (errorMsg) setErrorMsg(null);
              }}
              aria-invalid={Boolean(errorMsg)}
              placeholder="Enter 12-digit Transaction ID / UTR"
              className={`w-full px-3 py-2.5 bg-white border text-[12px] text-[#111111] placeholder:text-[#9A9186] focus:outline-none transition-colors ${
                errorMsg
                  ? 'border-[#DC2626] focus:border-[#DC2626]'
                  : 'border-[#D8CEC0] focus:border-[#111111]'
              }`}
            />
            {errorMsg && (
              <p
                role="alert"
                className="flex items-start gap-1.5 text-[11px] font-medium text-[#DC2626] pt-0.5"
              >
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" strokeWidth={2} />
                <span>{errorMsg}</span>
              </p>
            )}
          </div>

          {/* Verify Payment & Start Test Button */}
          <button
            type="submit"
            disabled={isVerifying || paymentConfirmed}
            className="w-full inline-flex items-center justify-center gap-2.5 px-6 py-3 bg-[#111111] text-[#F7F1E9] text-[11px] tracking-[0.2em] uppercase hover:bg-[#2A2622] disabled:opacity-80 transition-colors shadow-sm"
          >
            {paymentConfirmed ? (
              <>
                <CheckCircle2 className="w-4 h-4 text-[#D6C2A0]" strokeWidth={1.8} />
                <span>Verified · Starting Eye Test...</span>
              </>
            ) : isVerifying ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#D6C2A0]" strokeWidth={1.8} />
                <span>Verifying Transaction ID...</span>
              </>
            ) : (
              <>
                <span>Verify &amp; Start Eye Test</span>
                <ArrowRight className="w-3.5 h-3.5 text-[#D6C2A0]" strokeWidth={1.6} />
              </>
            )}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[10px] text-[#777067] pt-0.5">
            <ShieldCheck className="w-3.5 h-3.5 text-[#9F8354]" strokeWidth={1.6} />
            <span>Valid payment Transaction ID is required to start the test</span>
          </div>
        </form>
      </div>
    </div>
  );
};
