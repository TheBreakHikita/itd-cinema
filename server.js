const { loadConfig } = require('./src/config');
const { buildRuntime } = require('./src/runtime');

async function main() {
    const config = loadConfig();
    const runtime = await buildRuntime(config);

    runtime.server.listen(config.port, config.host, () => {
        console.log(`ИТД Cinema запущен: http://${config.host}:${config.port}`);
        console.log(`Публичный адрес: ${config.publicOrigin}`);
        console.log(`Админка: ${config.publicOrigin}/admin`);
    });
    runtime.start();

    let stopping = false;
    const shutdown = async (signal) => {
        if (stopping) return;
        stopping = true;
        console.log(`Получен ${signal}, остановка...`);
        try {
            await runtime.stop();
        } catch (err) {
            console.error('Ошибка остановки:', err);
        }
        process.exit(0);
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
    console.error('Не удалось запустить сервер:', err);
    process.exit(1);
});
