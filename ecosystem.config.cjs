module.exports = {
  apps: [
    {
      name: 'log-memo-v2',
      script: 'server.mjs',
      cwd: __dirname,
      env: {
        NODE_ENV: 'production',
        LOG_MEMO_V2_PORT: 3012,
        LOG_MEMO_V2_HOST: '127.0.0.1',
        STORE: 'postgres',
      },
    },
  ],
};
