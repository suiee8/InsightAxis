import registry from "../../../api/src/insightaxis_api/market_registry.json";

export type ActiveMarket = {
  id: string;
  venue: string;
  symbol: string;
  name: string;
  assetClass: "crypto" | "commodity";
  marketType: "spot" | "perp";
};

export const ACTIVE_MARKETS: readonly ActiveMarket[] = registry.map(
  ({ id, venue, symbol, name, assetClass, marketType }) => ({
    id, venue, symbol, name,
    assetClass: assetClass as ActiveMarket["assetClass"],
    marketType: marketType as ActiveMarket["marketType"],
  }),
);

export const activeMarket = (venue?: string, symbol?: string) =>
  ACTIVE_MARKETS.find((market) => market.venue === venue && market.symbol === symbol);

export const marketTypeLabel = (market: ActiveMarket) =>
  market.marketType === "perp" ? "USDT perpetual" : "USDT spot";

export const tradingPath = (market: Pick<ActiveMarket, "id">) => `/trading?market=${market.id}`;
