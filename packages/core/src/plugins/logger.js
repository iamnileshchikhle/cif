// Logs every send attempt and its outcome. Deliberately dependency-free —
// pass any console-like object (pino, winston, a test spy) as `logger`.
export function createLoggerPlugin({ logger = console, level = 'info' } = {}) {
  return {
    name: 'logger',

    beforeSend(context) {
      logger[level]?.('[cif] sending', {
        provider: context.message.provider,
        type: context.message.type,
        to: context.message.to
      });
      return true;
    },

    afterSend(context, result) {
      logger[level]?.('[cif] sent', {
        provider: context.message.provider,
        status: result?.status,
        messageId: result?.messageId ?? null
      });
    },

    onError(context, error) {
      logger.error?.('[cif] send failed', {
        provider: context.message.provider,
        error: error.message
      });
    }
  };
}
