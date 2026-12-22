import type { AppSettings } from '../../../shared/types.js'
import { endpoint, request, Problem } from '../../utils/http.js'

export class Jellyfin {
  constructor(private config: AppSettings['jellyfin']) {}
  private call(path: string, method: string) {
    return request(endpoint(this.config.url, path), {
      method,
      headers: { 'X-Emby-Token': this.config.apiKey },
    })
  }
  async test() {
    const info = (await this.call('/System/Info', 'GET')).json()
    if (!info.Version && !info.ServerName && !info.Id) throw new Problem('Jellyfin 响应异常')
  }
  async scan() {
    await this.call('/Library/Refresh', 'POST')
  }
}
