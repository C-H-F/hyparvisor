import { nanoid } from 'nanoid';

type LiveResponse = {
  id: string;
  keepAliveTime: number;
  lastRequest: number;
  response: string;
  done: boolean;
};

const liveResponses = {} as Record<string, LiveResponse>;
export function makeLiveResponse(options?: { keepAliveTime?: number }) {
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
  return { response: liveResponses[id].response, done: liveResponses[id].done };
}
