package chat.agentes.homewidgets

import android.appwidget.AppWidgetManager
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.os.Bundle
import android.view.View
import android.widget.RemoteViews
import org.json.JSONObject
import kotlin.math.max
import kotlin.math.min

/** One full RemoteViews update, including the empty state after sign-out or removal (ADR 0307). */
internal fun widgetViews(context: Context, card: JSONObject?, options: Bundle): RemoteViews {
  val views = RemoteViews(context.packageName, R.layout.home_widget)
  val config = context.resources.configuration
  val dark = config.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
  val height = if (config.orientation == Configuration.ORIENTATION_LANDSCAPE)
    options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110)
  else options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT, 110)
  val value = card?.optString("value").orEmpty()
  val status = card?.optString("status").orEmpty()
  val stamp = card?.optString("stamp").orEmpty()
  val lines = card?.optJSONArray("lines")
  val detail = if (lines == null) context.getString(R.string.home_widget_empty)
    else (0 until lines.length()).joinToString("\n") { lines.optString(it) }
  val accent = card?.optString(if (dark) "dark" else "light")
  val color = runCatching { Color.parseColor(accent) }.getOrDefault(context.getColor(R.color.home_widget_ink))

  fun text(id: Int, label: String) {
    views.setTextViewText(id, label)
    views.setViewVisibility(id, if (label.isEmpty()) View.GONE else View.VISIBLE)
  }

  views.setInt(R.id.home_widget_mark, "setColorFilter", color)
  text(R.id.home_widget_title, card?.optString("title") ?: context.getString(R.string.home_widget_brand))
  text(R.id.home_widget_value, value)
  text(R.id.home_widget_status, status)
  text(R.id.home_widget_stamp, stamp)
  // The date and status take precedence over extra lines. RemoteViews uses the system text size.
  val room = (height - 24) / config.fontScale - 18 - (if (value.isNotEmpty()) 36 else 0) -
    (if (stamp.isNotEmpty()) 18 else 0) - (if (status.isNotEmpty()) 18 else 0)
  val count = (room / 20).toInt().coerceIn(if (value.isEmpty() && status.isEmpty()) 1 else 0, 4)
  views.setInt(R.id.home_widget_lines, "setMaxLines", max(1, count))
  text(R.id.home_widget_lines, if (count == 0) "" else detail)
  val chart = card?.optJSONObject("chart")?.let { drawChart(it, color) }
  views.setImageViewBitmap(R.id.home_widget_chart, chart)
  views.setViewVisibility(R.id.home_widget_chart, if (chart != null) View.VISIBLE else View.INVISIBLE)
  return views
}

/** Only the small chart is a bitmap. The title, readings and date stay native, scalable and readable by TalkBack. */
private fun drawChart(chart: JSONObject, color: Int): Bitmap? {
  val points = chart.optJSONArray("points") ?: return null
  val n = points.length()
  if (n == 0) return null
  fun at(i: Int) = points.optDouble(i, 0.0).toFloat().coerceIn(0f, 1f)
  val bitmap = Bitmap.createBitmap(480, 96, Bitmap.Config.ARGB_8888)
  val w = bitmap.width.toFloat()
  val h = bitmap.height.toFloat()
  val canvas = Canvas(bitmap)
  val ink = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color }
  when (chart.optString("style")) {
    "line" -> {
      val path = Path()
      val y = { i: Int -> 5 + (h - 10) * (1 - at(i)) }
      path.moveTo(0f, y(0))
      for (i in 1 until n) path.lineTo((w - 5) * i / (n - 1), y(i))
      ink.style = Paint.Style.STROKE
      ink.strokeWidth = 4f
      ink.strokeJoin = Paint.Join.ROUND
      canvas.drawPath(path, ink)
      ink.style = Paint.Style.FILL
      canvas.drawRect(w - 10, y(n - 1) - 5, w, y(n - 1) + 5, ink)
    }
    "bars" -> {
      val step = w / n
      val zero = chart.optDouble("zero", 0.0).toFloat()
      for (i in 0 until n) {
        val top = (1 - max(zero, at(i))) * h
        val bottom = (1 - min(zero, at(i))) * h
        canvas.drawRoundRect(i * step, top, (i + 0.8f) * step, bottom, 4f, 4f, ink)
      }
    }
    else -> {
      ink.alpha = 32
      canvas.drawRoundRect(0f, 38f, w, 58f, 10f, 10f, ink)
      var x = 0f
      for (i in 0 until n) {
        ink.alpha = max(64, 255 - i * 50)
        val end = x + at(i) * w
        canvas.drawRoundRect(x, 38f, end, 58f, 6f, 6f, ink)
        x = end
      }
    }
  }
  return bitmap
}
