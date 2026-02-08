import { nanoid } from 'nanoid';

type LiveResponse = {
  id: string;
  keepAliveTime: number;
  lastRequest: number;
  response: string;
  done: boolean;
};

let cleanupInterval: NodeJS.Timeout | null = null;
const liveResponses = {} as Record<string, LiveResponse>;
export function makeLiveResponse(options?: { keepAliveTime?: number }) {
  if (cleanupInterval == null) {
    cleanupInterval = setInterval(() => {
      const now = Date.now();
      let continueSearch = true;
      while (continueSearch) {
        continueSearch = false;
        for (const key of Object.keys(liveResponses)) {
          const liveResponse = liveResponses[key];
          if (liveResponse.lastRequest + liveResponse.keepAliveTime < now) {
            continueSearch = true;
            delete liveResponses[key];
            break;
          }
        }
      }
      if (Object.keys(liveResponses).length == 0) {
        clearInterval(cleanupInterval!);
        cleanupInterval = null;
      }
    }, 60000);
  }

  const liveResponse: LiveResponse = {
    id: nanoid(),
    keepAliveTime: options?.keepAliveTime ?? 60000,
    lastRequest: Date.now(),
    response: '',
    done: false,
  };
  liveResponses[liveResponse.id] = liveResponse;
  return {
    getId: () => liveResponse.id,
    addChunk: (chunk: string) => {
      liveResponse.response += chunk;
    },
    getResponse: () => {
      liveResponse.lastRequest = Date.now();
      return liveResponse.response;
    },
    done: () => {
      liveResponse.done = true;
    },
  };
}
export function getLiveResponse(id: string) {
  if (!(id in liveResponses)) return { response: '', done: true };
  liveResponses[id].lastRequest = Date.now();
  return { response: liveResponses[id].response, done: liveResponses[id].done };
}
