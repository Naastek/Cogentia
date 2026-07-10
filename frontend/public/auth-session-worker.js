let authToken;

self.onconnect = (event) => {
  const port = event.ports[0];

  port.onmessage = (messageEvent) => {
    const message = messageEvent.data;
    if (!message || typeof message.id !== 'number') {
      return;
    }

    if (message.action === 'set' && typeof message.token === 'string' && message.token) {
      authToken = message.token;
      port.postMessage({ id: message.id });
      return;
    }

    if (message.action === 'clear') {
      authToken = undefined;
      port.postMessage({ id: message.id });
      return;
    }

    if (message.action === 'get') {
      port.postMessage({ id: message.id, token: authToken });
    }
  };

  port.start();
};
