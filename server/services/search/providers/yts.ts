import { endpoint, json, Problem } from '../../../utils/http.js'
import { magnet, parseLinks } from '../../../utils/parser.js'
import { date, rows, type Provider } from './common.js'

export const yts: Provider = async ({ source, query, options }) => {
  const response = await json(
    endpoint(source.url, '/api/v2/list_movies.json?query_term=' + encodeURIComponent(query)),
    options
  )
  if (!response.data || response.status === 'error') throw new Problem('YTS 响应异常')
  return rows(response.data.movies)
    .slice(0, 50)
    .flatMap((movie) =>
      rows(movie.torrents).flatMap((t) => {
        const title = [movie.title_long || movie.title, t.quality, t.type, t.video_codec]
          .filter(Boolean)
          .join(' ')
        return parseLinks(magnet(t.hash, title), {
          title,
          source: source.name,
          size: +t.size_bytes,
          seeders: +t.seeds,
          time: date(t.date_uploaded_unix || movie.date_uploaded_unix),
        })
      })
    )
}
