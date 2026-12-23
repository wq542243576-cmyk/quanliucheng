import { CircleHelp, CloudDownload, KeyRound, ListOrdered, Radio } from 'lucide-react'

export function Guide() {
  return (
    <div className="guide stack">
      <section className="card stack">
        <h2 className="row"><ListOrdered />快速上手 · 3 步自动入库</h2>
        <p>只搜索或复制链接可以直接用「资源搜索」。需要转存、下载或入库时，按需配置以下服务。每次修改后先保存设置，再测试连接。</p>
        <ol className="guideSteps">
          <li>
            <h3>连接 OpenList</h3>
            <p>在「系统设置 → 媒体联动」填局域网 IP 和映射端口，如 <code>http://192.168.1.10:5244</code>。共用 Docker 网络时可填 <code>http://openlist:5244</code>。</p>
            <p>填 Token 或账号密码，指定可写目录。先在 OpenList 配好离线工具，再按配置目录测试连接、选取默认工具并保存。</p>
          </li>
          <li>
            <h3>选择保存方式</h3>
            <p>在「网盘账号」填夸克或阿里云盘凭据，转存同平台的分享。保存磁力到云端可选 PikPak 或已配置的 OpenList。</p>
            <p>想保存在本地，就到「下载器」配置 Aria2 的 RPC 地址和密钥，或 qBittorrent 的 WebUI 地址和账号密码。</p>
          </li>
          <li>
            <h3>开启 Jellyfin 扫描</h3>
            <p>先把保存目录挂载给 Jellyfin，并将容器内的路径加入媒体库。确认能播放已有文件。</p>
            <p>在「媒体联动」填 Jellyfin 地址（如 <code>http://jellyfin:8096</code>）和 API Key，勾选「默认在完成后扫描媒体库」并保存。</p>
          </li>
        </ol>
      </section>

      <section className="card stack">
        <h2 className="row"><KeyRound />获取账号凭据</h2>
        <p>仅在自己的电脑上登录官方网页。按 F12 或使用浏览器菜单打开开发者工具。凭据只填入自己的 PanFlow，别分享截图、请求记录或配置文件。</p>
        <details>
          <summary>夸克网盘 Cookie</summary>
          <ol>
            <li>登录 <code>pan.quark.cn</code>，打开「网络 / Network」，选择 Fetch/XHR，再刷新文件列表。</li>
            <li>打开返回文件列表的请求，在「标头 → 请求标头」里找到 Cookie。</li>
            <li>复制完整的值，保留分号分隔的所有字段，省去字段名。填入「网盘账号 → 夸克网盘」。目标文件夹 ID 用 fid，根目录为 <code>0</code>。</li>
          </ol>
        </details>
        <details>
          <summary>阿里云盘 Refresh Token</summary>
          <ol>
            <li>登录 <code>www.alipan.com</code>，在「应用 / Application → 本地存储」选当前站点，展开登录数据。</li>
            <li>查找 <code>refresh_token</code>。若未显示，可在「网络」里查看网页刷新授权时的 token 请求，取最新的刷新令牌。</li>
            <li>只复制该字段的值，去掉引号，填入「网盘账号 → 阿里云盘 → Refresh Token」。避开短期的 access_token。Drive ID 可先留空，根目录填 <code>root</code>。</li>
          </ol>
        </details>
        <details>
          <summary>PikPak Access Token</summary>
          <ol>
            <li>登录 PikPak 网页版，打开「网络」，切换到自己的文件夹。</li>
            <li>选中文件列表请求，在「请求标头」里找到 Authorization，复制 <code>Bearer</code> 和空格之后的内容。</li>
            <li>填入「网盘账号 → PikPak → Access Token」，目标文件夹 ID 可留空。访问令牌过期后需重新获取。</li>
          </ol>
        </details>
        <details>
          <summary>OpenList 管理 Token</summary>
          <ol>
            <li>管理员登录 OpenList，进入「管理 → 设置 → 其他」，找到「令牌 / Token」。</li>
            <li>复制原值，填入「媒体联动 → OpenList → Token」，无需添加 Bearer 前缀。</li>
            <li>管理令牌权限很高。也可清空 Token，改用有列目录、写入、离线下载和查看任务权限的专用账号。</li>
          </ol>
        </details>
        <details>
          <summary>Jellyfin API Key</summary>
          <ol>
            <li>用管理员账号登录 Jellyfin 网页端，打开「控制台 → API 密钥」。</li>
            <li>点击「+」新建密钥，应用名称填 PanFlow，确认后复制生成的密钥。</li>
            <li>填入「媒体联动 → Jellyfin → API Key」。服务地址只填到服务根路径，去掉浏览器中的 <code>/web/</code> 部分。</li>
          </ol>
        </details>
      </section>

      <section className="card stack">
        <h2 className="row"><CloudDownload />网盘转存与磁力下载</h2>
        <div className="stack tight">
          <h3>已有分享链接</h3>
          <p>夸克和阿里云盘点「一键转存」，核对提取码、网盘目标文件夹 ID 后确认。百度、123、UC、115 等点「一键转存 → 复制分享信息」，将链接和提取码一起粘贴到对应网盘客户端。</p>
          <p>已有链接可直接用首页「粘贴链接直存」，一次粘贴一条分享和提取码，或一条磁力链接。</p>
        </div>
        <div className="stack tight">
          <h3>磁力链接点「一键下载」，按保存位置选通道</h3>
          <dl>
            <dt>OpenList 离线下载 · 推荐存网盘</dt>
            <dd>选择可写的网盘挂载目录，如 <code>/云盘/电影</code>，再选择支持磁力的离线工具。光鸭挂载可用原生工具时会自动选中 <code>GuangYaPan</code>，也可手动更换。用 aria2 等工具时先下载到临时目录，再由 OpenList 上传。</dd>
            <dt>PikPak 离线 · 节省本地空间</dt>
            <dd>直接在 PikPak 云端处理，命中缓存时可秒存，不占用本地 256 GB 硬盘存放影片。速度和容量取决于资源与账号额度。</dd>
            <dt>Aria2 / qBittorrent · 本地下载</dt>
            <dd>填下载器容器内的保存路径，如 <code>/downloads/movies</code>。文件留在本地，占用磁盘空间，需把该目录共享给 Jellyfin 才能入库。</dd>
          </dl>
        </div>
        <p>提交前可勾选刷新 OpenList 目录和扫描 Jellyfin。直存时请将刷新路径设为同一文件夹在 OpenList 中的挂载路径。「任务中心」会显示使用的工具和错误详情，OpenList 任务重试时可在原目录重新选工具。</p>
      </section>

      <section className="card stack">
        <h2 className="row"><Radio />让搜索源更全、更稳</h2>
        <p>搜索后可即时切换类别、平台和排序，部分来源失败时仍可筛选已返回的资源。去任务中心再返回会保留结果，点击「强制刷新」可重新请求。</p>
        <p>旧版可在「资源搜索」点「一键添加并保存」，或到「系统设置 → 搜索源」补充推荐搜索源。搜索词会发送给启用的来源，仅启用自己信任的服务。</p>
        <dl>
          <dt>默认启用 13 个来源</dt>
          <dd>PanSou 按磁力和各网盘平台轮流取数，Yuneu 云盘搜提供网盘分享。Bitsearch 最多搜索两页，去重后最多返回 40 条磁力。Knaben 支持中文，每次最多请求 100 条。APIBay 适合英文片名。</dd>
          <dd>AnimeGarden、Mikan 蜜柑、ACGNX、ACGNX 全球、ACG.RIP、Kisssub、Comicat 漫猫和 MioBT 补充动漫磁力或网盘分享。MioBT 使用 HTTP 明文传输搜索词和结果。</dd>
          <dt>按需启用 3 个来源</dt>
          <dd>可按网络情况开启 Nyaa 和 YTS，或配置 Torznab 接入自己的索引器。所有来源合计最多 48 个，包含已停用的来源。</dd>
          <dt>自建 PanSou</dt>
          <dd>在服务器项目目录运行 <code>docker compose --profile pansou up -d --build</code>。启动后将「搜索源 → PanSou」地址改为 <code>http://pansou:8888/api/search</code>，保存并测试。私有服务仍需能访问上游站点。</dd>
          <dt>接入 Prowlarr 或 Jackett</dt>
          <dd>在索引器中复制 Torznab Feed 地址，填入「搜索源 → Torznab」，如 <code>http://prowlarr:9696/1/api</code>。单独填 API Key，勾选启用并保存。索引器需返回磁力或 infoHash。</dd>
          <dt>添加自定义规则</dt>
          <dd>点「添加来源」，选 custom，填 URL 模板，如 <code>{'https://example.com/search?q={{query}}'}</code>。选择 RSS、HTML 或 JSON。JSON 可填列表路径 <code>data.items</code>，需要时再用 RE2 正则匹配完整链接和提取码。保存后测试连接。</dd>
        </dl>
      </section>

      <section className="card stack">
        <h2 className="row"><CircleHelp />常见问题</h2>
        <details>
          <summary>磁力或网盘搜不到怎么办？</summary>
          <p>切回「全部」，试试短片名、别名或英文名。查看搜索源状态，展开失败详情，必要时点「强制刷新」。在设置中确认来源已启用，逐个测试连接，单源超时可先设为 15000 毫秒。测试成功只说明能访问接口，仍可能没有匹配内容。</p>
        </details>
        <details>
          <summary>Cookie 失效或提示授权失败怎么办？</summary>
          <p>重新登录官方网页，按上方步骤获取新凭据并覆盖旧值。保存、测试连接，确认目标目录有写权限。先检查网盘里是否已有部分文件，再到任务中心重试。</p>
        </details>
        <details>
          <summary>Jellyfin 扫不到新片怎么办？</summary>
          <p>在任务中心确认下载和上传都完成，查看刷新与扫描结果。检查 OpenList 挂载缓存、Jellyfin 容器内的文件和读取权限，再核对媒体库目录、文件命名与 API Key。扫描是异步的，等待索引完成，必要时在控制台手动扫描并查看日志。</p>
        </details>
      </section>
    </div>
  )
}
