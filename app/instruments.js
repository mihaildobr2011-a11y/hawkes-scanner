// Инструменты по умолчанию. Свои можно добавить в программе (Сканер → «Список»).
(function (root) {
  'use strict';
  const crypto = [
    ['BTC', 'Bitcoin'], ['ETH', 'Ethereum'], ['SOL', 'Solana'], ['XRP', 'XRP'], ['BNB', 'BNB'],
    ['DOGE', 'Dogecoin'], ['ADA', 'Cardano'], ['TRX', 'TRON'], ['LINK', 'Chainlink'], ['AVAX', 'Avalanche'],
    ['SUI', 'Sui'], ['DOT', 'Polkadot'], ['LTC', 'Litecoin'], ['BCH', 'Bitcoin Cash'], ['NEAR', 'NEAR'],
    ['APT', 'Aptos'], ['UNI', 'Uniswap'], ['ATOM', 'Cosmos'], ['ARB', 'Arbitrum'], ['OP', 'Optimism'],
    ['XLM', 'Stellar'], ['HBAR', 'Hedera'], ['ETC', 'Ethereum Classic'], ['AAVE', 'Aave'], ['INJ', 'Injective'],
    ['TIA', 'Celestia'], ['WLD', 'Worldcoin'], ['1000PEPE', 'Pepe ×1000'], ['ENA', 'Ethena'], ['TAO', 'Bittensor'],
    ['HYPE', 'Hyperliquid'], ['ZEC', 'Zcash'], ['XMR', 'Monero'],
  ].map(([s, name]) => ({ src: 'bybit', group: 'crypto', symbol: s + 'USDT', label: s, name, quote: 'USDT' }));

  const share = (s, name) => ({ src: 'moex', group: 'moex', symbol: s, label: s, name, quote: '₽', engine: 'stock', market: 'shares', board: 'TQBR' });
  const moex = [
    { src: 'moex', group: 'moex', symbol: 'IMOEX', label: 'IMOEX', name: 'Индекс Мосбиржи', quote: 'п.', engine: 'stock', market: 'index', board: 'SNDX' },
    ...[
      ['SBER', 'Сбербанк'], ['GAZP', 'Газпром'], ['LKOH', 'Лукойл'], ['ROSN', 'Роснефть'], ['NVTK', 'Новатэк'],
      ['YDEX', 'Яндекс'], ['T', 'Т-Технологии'], ['VTBR', 'ВТБ'], ['GMKN', 'Норникель'], ['PLZL', 'Полюс'],
      ['TATN', 'Татнефть'], ['SNGSP', 'Сургутнефтегаз-п'], ['OZON', 'Озон'], ['X5', 'X5'], ['MGNT', 'Магнит'],
      ['ALRS', 'Алроса'], ['CHMF', 'Северсталь'], ['NLMK', 'НЛМК'], ['MAGN', 'ММК'], ['TRNFP', 'Транснефть-п'],
      ['SBERP', 'Сбербанк-п'], ['AFLT', 'Аэрофлот'], ['AFKS', 'АФК Система'], ['PHOR', 'ФосАгро'], ['MOEX', 'Мосбиржа'],
      ['MTSS', 'МТС'], ['RUAL', 'Русал'], ['IRAO', 'Интер РАО'], ['PIKK', 'ПИК'], ['SMLT', 'Самолёт'],
      ['VKCO', 'ВК'], ['POSI', 'Позитив'], ['HEAD', 'Хэдхантер'],
    ].map(([s, n]) => share(s, n)),
    { src: 'moex', group: 'moex', symbol: 'CNYRUB_TOM', label: 'CNY/RUB', name: 'Юань', quote: '₽', engine: 'currency', market: 'selt', board: 'CETS' },
  ];

  // Эталон для сравнения z-score цены на графике
  const BENCH = { crypto: ['BTCUSDT', 'ETHUSDT'], moex: ['IMOEX', 'SBER'] };
  const GROUPS = { crypto: 'Крипта · Bybit', moex: 'Мосбиржа' };

  root.Instruments = { DEFAULT: [...crypto, ...moex], BENCH, GROUPS, share };
})(window);
