package app.sonora.player

import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.ImageView
import android.widget.TextView

/** Eine Zeilenform für Titel, Alben und Künstler. */
class LibraryAdapter(private val covers: CoverLoader) : BaseAdapter() {
    var items: List<Any> = emptyList()
        set(value) {
            field = value
            notifyDataSetChanged()
        }
    var playingId: Long? = null
        set(value) {
            if (field == value) return
            field = value
            notifyDataSetChanged()
        }

    private class Row(view: View) {
        val cover: ImageView = view.findViewById<ImageView>(R.id.row_cover).apply { clipToOutline = true }
        val title: TextView = view.findViewById(R.id.row_title)
        val subtitle: TextView = view.findViewById(R.id.row_subtitle)
        val meta: TextView = view.findViewById(R.id.row_meta)
    }

    override fun getCount() = items.size
    override fun getItem(position: Int) = items[position]
    override fun getItemId(position: Int) = position.toLong()

    override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
        val view = convertView
            ?: LayoutInflater.from(parent.context).inflate(R.layout.row, parent, false).also { it.tag = Row(it) }
        val row = view.tag as Row
        val context = view.context
        var playing = false
        when (val item = items[position]) {
            is Track -> {
                playing = item.id == playingId
                row.title.text = item.title
                row.subtitle.text = context.artistName(item.artist)
                row.meta.text = formatTime(item.durationMs)
                covers.into(row.cover, item.albumId, CoverLoader.SMALL)
            }
            is Album -> {
                row.title.text = item.title.ifEmpty { context.getString(R.string.unknown_album) }
                row.subtitle.text = context.artistName(item.artist)
                row.meta.text = item.tracks.size.toString()
                covers.into(row.cover, item.id, CoverLoader.SMALL)
            }
            is Artist -> {
                row.title.text = context.artistName(item.name)
                row.subtitle.text =
                    context.resources.getQuantityString(R.plurals.track_count, item.tracks.size, item.tracks.size)
                row.meta.text = ""
                covers.into(row.cover, item.tracks.first().albumId, CoverLoader.SMALL)
            }
        }
        row.title.setTextColor(context.getColor(if (playing) R.color.accent else R.color.text_primary))
        return view
    }
}
