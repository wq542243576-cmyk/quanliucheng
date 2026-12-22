import type { AppSettings, TransferRequest } from '../../../shared/types.js'
import { json, Problem } from '../../utils/http.js'
import { parseLinks } from '../../utils/parser.js'
import { running, done, failure, type Client } from './client.js'

export class Quark implements Client {
  constructor(
    private config: AppSettings['quark'],
    private base = 'https://drive-pc.quark.cn/1/clouddrive'
  ) {}
  private async call(path: string, params: Record<string, string> = {}, body?: unknown) {
    const query = new URLSearchParams({ pr: 'ucpro', fr: 'pc', uc_param_str: '', ...params })
    const response = await json(this.base + '/' + path + '?' + query, {
      headers: {
        Cookie: this.config.cookie,
        Referer: 'https://pan.quark.cn/',
        'User-Agent': 'Mozilla/5.0',
      },
      json: body,
    })
    if (response.code || !response.data)
      throw new Problem('夸克请求失败，请检查 Cookie、分享有效期与提取码', 502)
    return response
  }
  async folders(id = '0') {
    const { data } = await this.call('file/sort', {
      pdir_fid: id,
      _page: '1',
      _size: '100',
      _fetch_total: '1',
    })
    return (Array.isArray(data.list) ? data.list : [])
      .filter((f: any) => f.dir || f.file_type === 0)
      .map((f: any) => ({ id: f.fid, name: f.file_name }))
  }
  async test() {
    await this.folders(this.config.folderId || '0')
  }
  async start(task: TransferRequest) {
    const pwd_id = parseLinks(task.url)[0].shareId!
    const prefix = 'share/sharepage/'
    const token = await this.call(prefix + 'token', {}, { pwd_id, passcode: task.code || '' })
    const stoken = token.data.stoken
    if (!stoken) throw new Problem('无法获取夸克分享凭据')
    const files = []
    for (let page = 1; ; page++) {
      const result = await this.call(prefix + 'detail', {
        pwd_id,
        stoken,
        pdir_fid: '0',
        force: '0',
        _page: String(page),
        _size: '100',
        _fetch_total: '1',
        fetch_share: '1',
      })
      const list = Array.isArray(result.data.list) ? result.data.list : []
      files.push(...list)
      if (files.length > 1000 || page > 10) throw new Problem('分享根目录文件过多')
      if (!list.length || files.length >= (result.metadata?._total ?? files.length)) break
    }
    if (!files.length) throw new Problem('夸克分享为空')
    const save = await this.call(
      prefix + 'save',
      {},
      {
        fid_list: files.map((f) => f.fid),
        fid_token_list: files.map((f) => f.share_fid_token),
        to_pdir_fid: task.target || '0',
        pwd_id,
        stoken,
        pdir_fid: '0',
        scene: 'link',
      }
    )
    return running(save.data.task_id)
  }
  async check(id: string) {
    const { data } = await this.call('task', { task_id: id, retry_index: '0' })
    if (data.status === 2) return done()
    if (data.status !== 0 && data.status !== 1) failure('夸克转存失败，任务状态异常')
    return running(id, data.progress)
  }
}
