/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_RAZORPAY_KEY_ID?: string;
  readonly VITE_RAZORPAY_CONFIG_API_URL?: string;
  readonly VITE_RAZORPAY_ORDER_API_URL?: string;
  readonly VITE_RAZORPAY_VERIFY_API_URL?: string;
  readonly VITE_RAZORPAY_EXCHANGE_RATES_API_URL?: string;
  readonly VITE_CONTACT_API_URL?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_MCT_ENROLLMENT_API_URL?: string;
  readonly VITE_CAREER_API_URL?: string;
  readonly VITE_CAREER_OPENINGS_API_URL?: string;
  readonly VITE_ADMIN_CAREER_OPENINGS_API_URL?: string;
  readonly VITE_NEWSLETTER_API_URL?: string;
  readonly VITE_CLOUDINARY_CLOUD_NAME?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

interface RazorpayOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  image?: string;
  order_id: string;
  timeout?: number;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
    method?: string;
  };
  notes?: Record<string, string>;
  theme?: {
    color?: string;
    backdrop_color?: string;
  };
  readonly?: {
    contact?: boolean;
    email?: boolean;
    name?: boolean;
  };
  retry?: {
    enabled?: boolean;
  };
  modal?: {
    backdropclose?: boolean;
    escape?: boolean;
    handleback?: boolean;
    confirm_close?: boolean;
    ondismiss?: () => void;
  };
  config?: {
    display?: {
      language?: string;
      sequence?: string[];
      blocks?: Record<
        string,
        {
          name: string;
          instruments: Array<{
            method: string;
          }>;
        }
      >;
      preferences?: {
        show_default_blocks?: boolean;
      };
    };
  };
  handler?: (response: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  }) => void | Promise<void>;
}

interface RazorpayFailedResponse {
  error?: {
    code?: string;
    description?: string;
    reason?: string;
    source?: string;
    step?: string;
    metadata?: {
      order_id?: string;
      payment_id?: string;
    };
  };
}

interface RazorpayInstance {
  open: () => void;
  on?: (event: 'payment.failed', callback: (response: RazorpayFailedResponse) => void) => void;
}

interface Window {
  Razorpay?: new (options: RazorpayOptions) => RazorpayInstance;
  turnstile?: CloudflareTurnstile;
}

interface CloudflareTurnstile {
  render: (container: HTMLElement, options: CloudflareTurnstileOptions) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
}

interface CloudflareTurnstileOptions {
  sitekey: string;
  size: 'flexible';
  theme: 'light';
  callback: (token: string) => void;
  'expired-callback': () => void;
  'error-callback': () => void;
}
