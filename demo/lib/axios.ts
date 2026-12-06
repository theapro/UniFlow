import axios, { AxiosError, type AxiosResponse } from "axios";
import { dispatch } from "@/lib/mock";
import { sleep } from "@/lib/mock/core";

function parseBody(data: unknown): unknown {
  if (typeof data !== "string") return data;
  try {
    return JSON.parse(data);
  } catch {
    return data;
  }
}

const axiosInstance = axios.create({
  baseURL: "",
  headers: {
    "Content-Type": "application/json",
  },
  // Every request is served by the in-browser demo backend.
  adapter: async (config) => {
    await sleep(120 + Math.random() * 220);
    const res = await dispatch(
      config.method ?? "get",
      config.url ?? "/",
      config.params ?? {},
      parseBody(config.data),
    );
    const response: AxiosResponse = {
      data: res.data,
      status: res.status,
      statusText: res.status < 400 ? "OK" : "Error",
      headers: {},
      config,
      request: {},
    };
    if (res.status >= 400) {
      throw new AxiosError(
        res.data?.message ?? `Request failed with status code ${res.status}`,
        res.status >= 500 ? AxiosError.ERR_BAD_RESPONSE : AxiosError.ERR_BAD_REQUEST,
        config,
        {},
        response,
      );
    }
    return response;
  },
});

export default axiosInstance;
