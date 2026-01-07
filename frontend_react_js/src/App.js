import React, { useEffect, useMemo, useState } from "react";
import "./App.css";

/**
 * Rates + caching design:
 * - Fetch endpoint precedence:
 *   1) REACT_APP_API_BASE (assumed to expose GET /latest?base=USD)
 *   2) REACT_APP_BACKEND_URL (assumed to expose GET /latest?base=USD)
 *   3) public fallback: https://api.exchangerate.host/latest?base=USD
 * - Cache last-good rates in localStorage with TTL (default 60 minutes).
 * - If network fetch fails, attempt to use stale cache (and show a visible warning).
 * - If nothing available, show an error state.
 */

const CACHE_KEY = "cc:last_good_rates_v1";
const DEFAULT_TTL_MS = 60 * 60 * 1000;

// A small, practical list to keep UI simple and predictable for tests.
const DEFAULT_CURRENCIES = [
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "AUD",
  "CAD",
  "CHF",
  "CNY",
  "SEK",
  "NZD",
  "INR",
  "BRL",
  "MXN",
  "SGD",
  "HKD",
  "NOK",
  "KRW",
  "TRY",
  "ZAR",
];

/**
 * PUBLIC_INTERFACE
 * Formats a number for display as a converted amount, keeping a professional look.
 */
function formatConvertedAmount(value) {
  /** This is a public function. */
  if (value == null || Number.isNaN(value)) return "";
  // Keep it readable for currency values without over-rounding.
  return new Intl.NumberFormat(undefined, { maximumFractionDigits: 6 }).format(value);
}

/**
 * PUBLIC_INTERFACE
 * Returns the configured API base URL based on env precedence.
 */
function getApiBaseUrl() {
  /** This is a public function. */
  const fromEnv =
    (process.env.REACT_APP_API_BASE && process.env.REACT_APP_API_BASE.trim()) ||
    (process.env.REACT_APP_BACKEND_URL && process.env.REACT_APP_BACKEND_URL.trim()) ||
    "";

  return fromEnv.replace(/\/+$/, ""); // trim trailing slash
}

function buildLatestUrl(baseCurrency) {
  const apiBase = getApiBaseUrl();
  if (apiBase) {
    // Convention: both env-provided endpoints expected to support this shape.
    return `${apiBase}/latest?base=${encodeURIComponent(baseCurrency)}`;
  }
  // CORS-friendly fallback
  return `https://api.exchangerate.host/latest?base=${encodeURIComponent(baseCurrency)}`;
}

function nowMs() {
  return Date.now();
}

function readRatesCache() {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeRatesCache(payload) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {
    // ignore storage errors (quota/private mode)
  }
}

function isRatesPayloadValid(payload) {
  return (
    payload &&
    typeof payload === "object" &&
    payload.base &&
    payload.rates &&
    typeof payload.rates === "object" &&
    Object.keys(payload.rates).length > 0
  );
}

function isCacheFresh(cachePayload, ttlMs) {
  if (!cachePayload || typeof cachePayload.timestamp !== "number") return false;
  return nowMs() - cachePayload.timestamp <= ttlMs;
}

/**
 * PUBLIC_INTERFACE
 * Fetches latest rates for a base currency with cache+fallback behavior.
 * Returns: { ratesPayload, usedCache, isStale, message }
 */
async function fetchRatesWithCache(baseCurrency, ttlMs = DEFAULT_TTL_MS) {
  /** This is a public function. */
  const cache = readRatesCache();
  const cacheHasBase = cache && cache.base === baseCurrency && isRatesPayloadValid(cache);

  // If cache is fresh, return immediately (fast, avoids rate limits).
  if (cacheHasBase && isCacheFresh(cache, ttlMs)) {
    return {
      ratesPayload: cache,
      usedCache: true,
      isStale: false,
      message: "Using cached rates (fresh).",
    };
  }

  const url = buildLatestUrl(baseCurrency);

  try {
    const res = await fetch(url, { method: "GET" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    // Normalize: exchangerate.host returns { base, rates, date, ... }
    const normalized = {
      base: data?.base || baseCurrency,
      rates: data?.rates || {},
      fetchedAt: data?.date || null,
      timestamp: nowMs(),
      source: getApiBaseUrl() ? "env" : "public",
      url,
    };

    if (!isRatesPayloadValid(normalized)) {
      throw new Error("Invalid rates payload");
    }

    writeRatesCache(normalized);
    return {
      ratesPayload: normalized,
      usedCache: false,
      isStale: false,
      message: "",
    };
  } catch (err) {
    // Network/API error: use stale cache if available.
    if (cacheHasBase) {
      return {
        ratesPayload: cache,
        usedCache: true,
        isStale: true,
        message: "Network error — using cached rates (may be stale).",
      };
    }

    return {
      ratesPayload: null,
      usedCache: false,
      isStale: false,
      message:
        "Unable to load exchange rates right now. Please try again later (no cached rates available).",
    };
  }
}

function computeConversion(amountNumber, from, to, ratesPayload) {
  if (!ratesPayload || !ratesPayload.rates) return null;
  if (!from || !to) return null;
  if (!Number.isFinite(amountNumber) || amountNumber <= 0) return null;

  // Payload contains rates relative to base == ratesPayload.base
  const base = ratesPayload.base;
  const rates = ratesPayload.rates;

  // Treat base as 1 even if absent.
  const rateBaseToFrom = from === base ? 1 : rates[from];
  const rateBaseToTo = to === base ? 1 : rates[to];

  if (!Number.isFinite(rateBaseToFrom) || !Number.isFinite(rateBaseToTo)) return null;

  // Convert: from -> base -> to
  const amountInBase = amountNumber / rateBaseToFrom;
  const converted = amountInBase * rateBaseToTo;
  return converted;
}

// PUBLIC_INTERFACE
function App() {
  /** This is a public function. */
  const [amount, setAmount] = useState("");
  const [fromCurrency, setFromCurrency] = useState("USD");
  const [toCurrency, setToCurrency] = useState("EUR");

  const [ratesPayload, setRatesPayload] = useState(null);
  const [isLoadingRates, setIsLoadingRates] = useState(false);

  const [statusMessage, setStatusMessage] = useState(""); // informational
  const [errorMessage, setErrorMessage] = useState(""); // blocking errors
  const [isUsingStaleCache, setIsUsingStaleCache] = useState(false);

  const [converted, setConverted] = useState(null);

  const amountNumber = useMemo(() => {
    if (amount === "") return NaN;
    const n = Number(amount);
    return n;
  }, [amount]);

  const amountValidation = useMemo(() => {
    if (amount.trim() === "") return { ok: false, message: "Amount is required." };
    if (!Number.isFinite(amountNumber)) return { ok: false, message: "Amount must be a number." };
    if (amountNumber <= 0) return { ok: false, message: "Amount must be greater than 0." };
    return { ok: true, message: "" };
  }, [amount, amountNumber]);

  const canConvert = amountValidation.ok && !!fromCurrency && !!toCurrency && fromCurrency !== toCurrency;

  const currencies = useMemo(() => {
    // Ensure the currently selected currencies are present even if not in defaults.
    const set = new Set(DEFAULT_CURRENCIES);
    set.add(fromCurrency);
    set.add(toCurrency);
    return Array.from(set).sort();
  }, [fromCurrency, toCurrency]);

  // Load initial rates for the initial base (we use fromCurrency as base to simplify later conversions).
  useEffect(() => {
    let cancelled = false;

    async function loadRates() {
      setIsLoadingRates(true);
      setErrorMessage("");
      setStatusMessage("");

      const result = await fetchRatesWithCache(fromCurrency, DEFAULT_TTL_MS);
      if (cancelled) return;

      setRatesPayload(result.ratesPayload);
      setIsUsingStaleCache(!!result.isStale);

      if (!result.ratesPayload) {
        setErrorMessage(result.message);
      } else if (result.message) {
        setStatusMessage(result.message);
      } else {
        setStatusMessage("");
      }

      setIsLoadingRates(false);
    }

    loadRates();

    return () => {
      cancelled = true;
    };
  }, [fromCurrency]);

  // Whenever inputs change, keep the converted display up-to-date when possible
  useEffect(() => {
    const computed = computeConversion(amountNumber, fromCurrency, toCurrency, ratesPayload);
    setConverted(computed);
  }, [amountNumber, fromCurrency, toCurrency, ratesPayload]);

  const onSwap = async () => {
    // Swap currencies and keep UX snappy. Rates will re-fetch due to fromCurrency change.
    setStatusMessage("");
    setErrorMessage("");
    setConverted(null);

    setFromCurrency(toCurrency);
    setToCurrency(fromCurrency);
  };

  const onConvert = async (e) => {
    e.preventDefault();

    setErrorMessage("");
    setStatusMessage("");

    if (!amountValidation.ok) {
      setErrorMessage(amountValidation.message);
      return;
    }
    if (fromCurrency === toCurrency) {
      setErrorMessage("From and To currencies must be different.");
      return;
    }

    // Ensure we have rates for the current base (fromCurrency). If not, try to fetch now.
    if (!ratesPayload || ratesPayload.base !== fromCurrency) {
      setIsLoadingRates(true);
      const result = await fetchRatesWithCache(fromCurrency, DEFAULT_TTL_MS);
      setIsLoadingRates(false);

      setRatesPayload(result.ratesPayload);
      setIsUsingStaleCache(!!result.isStale);

      if (!result.ratesPayload) {
        setErrorMessage(result.message);
        return;
      }
      if (result.message) setStatusMessage(result.message);
    }

    const computed = computeConversion(amountNumber, fromCurrency, toCurrency, {
      ...ratesPayload,
      base: fromCurrency,
    });

    // Note: if ratesPayload.base is fromCurrency already, this works as expected.
    // If not, we just refreshed above.
    const finalComputed = computeConversion(amountNumber, fromCurrency, toCurrency, ratesPayload);

    if (finalComputed == null) {
      setErrorMessage("Conversion unavailable for the selected currencies.");
      return;
    }

    setConverted(finalComputed);
  };

  const apiInfo = useMemo(() => {
    const apiBase = getApiBaseUrl();
    if (apiBase) return `Rates source: ${apiBase}`;
    return "Rates source: exchangerate.host (public fallback)";
  }, []);

  return (
    <div className="App">
      <main className="page">
        <section className="card" aria-label="Currency Converter">
          <header className="header">
            <h1 className="title">Currency Converter</h1>
            <p className="subtitle">Convert between currencies with live exchange rates and smart caching.</p>
          </header>

          <form className="converter" onSubmit={onConvert}>
            <div className="row">
              <div className="field field-amount">
                <label className="label" htmlFor="amount-input">
                  Amount
                </label>
                <input
                  id="amount-input"
                  name="amount"
                  className={`input ${!amountValidation.ok && amount.trim() !== "" ? "input-error" : ""}`}
                  type="text"
                  inputMode="decimal"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  aria-invalid={!amountValidation.ok && amount.trim() !== "" ? "true" : "false"}
                  aria-describedby="amount-help"
                />
                <div id="amount-help" className="help">
                  {!amountValidation.ok ? amountValidation.message : "Enter a positive number."}
                </div>
              </div>

              <div className="field field-currency">
                <label className="label" htmlFor="from-select">
                  From
                </label>
                <select
                  id="from-select"
                  name="from"
                  className="select"
                  value={fromCurrency}
                  onChange={(e) => setFromCurrency(e.target.value)}
                >
                  {currencies.map((c) => (
                    <option key={`from-${c}`} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field field-swap">
                <span className="label label-hidden">Swap</span>
                <button
                  type="button"
                  className="btn btn-swap"
                  onClick={onSwap}
                  aria-label="Swap"
                  title="Swap currencies"
                >
                  ⇄
                </button>
              </div>

              <div className="field field-converted">
                <label className="label" htmlFor="converted-output">
                  Converted
                </label>
                <output
                  id="converted-output"
                  className="output"
                  aria-live="polite"
                  aria-label="Converted amount"
                >
                  {converted == null ? "—" : formatConvertedAmount(converted)}
                </output>
              </div>

              <div className="field field-currency">
                <label className="label" htmlFor="to-select">
                  To
                </label>
                <select
                  id="to-select"
                  name="to"
                  className="select"
                  value={toCurrency}
                  onChange={(e) => setToCurrency(e.target.value)}
                >
                  {currencies.map((c) => (
                    <option key={`to-${c}`} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <div className="field field-action">
                <span className="label label-hidden">Convert</span>
                <button
                  type="submit"
                  className="btn btn-primary"
                  aria-label="Convert"
                  disabled={!canConvert || isLoadingRates}
                  title={!canConvert ? "Enter a valid amount and choose different currencies" : "Convert"}
                >
                  {isLoadingRates ? "Loading…" : "Convert"}
                </button>
              </div>
            </div>

            <div className="messages" aria-live="polite">
              {errorMessage ? (
                <div className="alert alert-error" role="alert">
                  {errorMessage}
                </div>
              ) : null}

              {!errorMessage && statusMessage ? (
                <div className={`alert ${isUsingStaleCache ? "alert-warn" : "alert-info"}`} role="status">
                  {statusMessage}
                </div>
              ) : null}

              {!errorMessage && !statusMessage ? (
                <div className="meta" role="note">
                  {apiInfo}
                </div>
              ) : (
                <div className="meta" role="note">
                  {apiInfo}
                </div>
              )}
            </div>
          </form>
        </section>
      </main>
    </div>
  );
}

export default App;
