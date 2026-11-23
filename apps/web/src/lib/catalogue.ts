/** Live exchange products shown in the Atlas. */
export const ASSET_CLASSES = [
  {
    slug: "crypto", name: "Crypto", kind: "Spot markets",
    providers: "Binance, Bybit, Coinbase and Gate",
    description: "Trade prices and volume for digital assets. Binance and Bybit stream directly to the browser. Coinbase and Gate use the InsightAxis relay.",
  },
  {
    slug: "equities", name: "Equities", kind: "Tokenized stocks",
    providers: "Gate xStocks spot markets",
    description: "Chart exchange-traded tokens linked to listed stocks such as Apple, Microsoft and NVIDIA. The chart follows the token’s own price and liquidity.",
  },
  {
    slug: "forex", name: "Forex", kind: "Currency against a stablecoin",
    providers: "Binance spot EUR/USDT",
    description: "Follow the price of the euro in Tether. The quote currency is USDT, and trades come from Binance’s order book.",
  },
  {
    slug: "commodities", name: "Commodities", kind: "Gold-backed tokens",
    providers: "Binance spot PAXG/USDT",
    description: "Chart the market for PAX Gold, a gold-backed token quoted in Tether.",
  },
  {
    slug: "indices", name: "Indices", kind: "Tokenized ETFs",
    providers: "Gate xStocks spot markets",
    description: "Follow tokens linked to index ETFs, including SPDR S&P 500 ETF and Invesco Nasdaq-100 ETF. The chart tracks the exchange-traded ETF token.",
  },
  {
    slug: "derivatives", name: "Derivatives", kind: "Linear perpetuals",
    providers: "Binance and Bybit perpetuals",
    description: "Chart perpetual contracts alongside available funding and open interest.",
  },
];
