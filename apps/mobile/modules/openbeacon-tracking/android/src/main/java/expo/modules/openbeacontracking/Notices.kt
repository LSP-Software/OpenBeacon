package expo.modules.openbeacontracking

import android.Manifest
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.annotation.StringRes
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import expo.modules.openbeacontracking.capture.TrackingCaptureService

enum class NoticeSlot(
  val key: String,
  val id: Int,
) {
  COMPATIBILITY("compatibility", 7261),
  SHARING_CHANGED("sharingChanged", 7262),
  LOCATION_PERMISSION("locationPermission", 7263),
  SIGNED_OUT("signedOut", 7264),
  LOCATION_SERVICES("locationServices", 7265),
  ;

  companion object {
    fun of(key: String) = entries.firstOrNull { it.key == key } ?: throw IllegalArgumentException("Unknown notice slot $key.")
  }
}

enum class Notice(
  val kind: String,
  val slot: NoticeSlot,
  @StringRes val title: Int,
  @StringRes val body: Int,
  val link: String? = null,
) {
  APP_TOO_OLD("appTooOld", NoticeSlot.COMPATIBILITY, R.string.openbeacon_notice_app_too_old_title, R.string.openbeacon_notice_app_too_old_body),
  SERVER_TOO_OLD("serverTooOld", NoticeSlot.COMPATIBILITY, R.string.openbeacon_notice_sharing_paused_title, R.string.openbeacon_notice_server_updating_body),
  SELF_HOSTED_SERVER_TOO_OLD(
    "selfHostedServerTooOld",
    NoticeSlot.COMPATIBILITY,
    R.string.openbeacon_notice_sharing_paused_title,
    R.string.openbeacon_notice_self_hosted_server_too_old_body,
  ),
  OUT_OF_SYNC("outOfSync", NoticeSlot.COMPATIBILITY, R.string.openbeacon_notice_sharing_paused_title, R.string.openbeacon_notice_out_of_sync_body),
  LOCATION_PERMISSION(
    "locationPermission",
    NoticeSlot.LOCATION_PERMISSION,
    R.string.openbeacon_notice_location_permission_title,
    R.string.openbeacon_notice_location_permission_body,
    "openbeacon:///account/overview",
  ),
  LOCATION_SERVICES(
    "locationServices",
    NoticeSlot.LOCATION_SERVICES,
    R.string.openbeacon_notice_location_services_title,
    R.string.openbeacon_notice_location_services_body,
    "openbeacon:///account/overview",
  ),
  LOCATION_SERVICES_CRASH_ALERTS(
    "locationServicesCrashAlerts",
    NoticeSlot.LOCATION_SERVICES,
    R.string.openbeacon_notice_location_services_title,
    R.string.openbeacon_notice_location_services_crash_alerts_body,
    "openbeacon:///account/overview",
  ),
  DEVICE_REMOVED("deviceRemoved", NoticeSlot.SIGNED_OUT, R.string.openbeacon_notice_signed_out_title, R.string.openbeacon_notice_device_removed_body),
  SIGNED_OUT("signedOut", NoticeSlot.SIGNED_OUT, R.string.openbeacon_notice_signed_out_title, R.string.openbeacon_notice_signed_out_body),
  SHARING_RESUMED("sharingResumed", NoticeSlot.SHARING_CHANGED, R.string.openbeacon_notice_sharing_resumed_title, R.string.openbeacon_notice_sharing_resumed_body),
  SHARING_STOPPED("sharingStopped", NoticeSlot.SHARING_CHANGED, R.string.openbeacon_notice_sharing_stopped_title, R.string.openbeacon_notice_sharing_stopped_body),
  SHARING_CHANGED("sharingChanged", NoticeSlot.SHARING_CHANGED, R.string.openbeacon_notice_sharing_changed_title, R.string.openbeacon_notice_sharing_changed_body),
  ;

  companion object {
    fun of(kind: String) = entries.firstOrNull { it.kind == kind } ?: throw IllegalArgumentException("Unknown notice $kind.")
  }
}

enum class EventNoticeKind(
  val kind: String,
  val tag: String,
  val channel: EventChannel?,
  val aboutOthers: Boolean,
) {
  ALERT("alert", "openbeacon_place_alert", EventChannel.PLACE_ALERTS, true),
  DRIVE_ALERT("driveAlert", "openbeacon_drive_alert", EventChannel.DRIVE_ALERTS, true),
  FLIGHT_ALERT("flightAlert", "openbeacon_flight_alert", EventChannel.FLIGHT_ALERTS, true),
  PLACES_CHANGED("placesChanged", "openbeacon_places_changed", null, true),
  GROUP_ACTIVITY("groupActivity", "openbeacon_group_activity", EventChannel.GROUP_ACTIVITY, true),
  ACCOUNT_ALERT("accountAlert", "openbeacon_account_alert", EventChannel.ACCOUNT_ALERTS, false),
  ;

  companion object {
    fun of(kind: String) = entries.firstOrNull { it.kind == kind } ?: throw IllegalArgumentException("Unknown event notice $kind.")
  }
}

enum class EventChannel(
  val id: String,
  @StringRes val title: Int,
  @StringRes val description: Int,
  val importance: Int,
) {
  PLACE_ALERTS(
    "openbeacon_place_alerts",
    R.string.openbeacon_place_alerts_channel,
    R.string.openbeacon_place_alerts_channel_description,
    NotificationManagerCompat.IMPORTANCE_DEFAULT,
  ),
  DRIVE_ALERTS(
    "openbeacon_drive_alerts",
    R.string.openbeacon_drive_alerts_channel,
    R.string.openbeacon_drive_alerts_channel_description,
    NotificationManagerCompat.IMPORTANCE_DEFAULT,
  ),
  FLIGHT_ALERTS(
    "openbeacon_flight_alerts",
    R.string.openbeacon_flight_alerts_channel,
    R.string.openbeacon_flight_alerts_channel_description,
    NotificationManagerCompat.IMPORTANCE_DEFAULT,
  ),
  GROUP_ACTIVITY(
    "openbeacon_group_activity",
    R.string.openbeacon_group_activity_channel,
    R.string.openbeacon_group_activity_channel_description,
    NotificationManagerCompat.IMPORTANCE_DEFAULT,
  ),
  ACCOUNT_ALERTS(
    "openbeacon_account_alerts",
    R.string.openbeacon_account_alerts_channel,
    R.string.openbeacon_account_alerts_channel_description,
    NotificationManagerCompat.IMPORTANCE_HIGH,
  ),
}

object Notices {
  private const val CHANNEL_ID = "openbeacon_sharing_alerts"
  private const val SUMMARY_TAG = "openbeacon_summary"
  private const val QUIET_MILLIS = 3_600_000L
  private val shownOnce = setOf(NoticeSlot.LOCATION_PERMISSION, NoticeSlot.LOCATION_SERVICES)

  fun removeOldChannels(context: Context) {
    NotificationManagerCompat.from(context).deleteNotificationChannel("openbeacon_app_compatibility")
  }

  fun areEnabled(context: Context): Boolean = isChannelEnabled(context, CHANNEL_ID)

  private fun isChannelEnabled(
    context: Context,
    channelId: String,
  ): Boolean {
    val manager = NotificationManagerCompat.from(context)
    return manager.areNotificationsEnabled() &&
      manager.getNotificationChannelCompat(channelId)?.importance != NotificationManagerCompat.IMPORTANCE_NONE &&
      (
        Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
          ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
      )
  }

  fun canShowSharing(context: Context): Boolean =
    areEnabled(context) &&
      NotificationManagerCompat.from(context).getNotificationChannelCompat(TrackingCaptureService.CHANNEL_ID)?.importance !=
      NotificationManagerCompat.IMPORTANCE_NONE

  fun show(
    context: Context,
    notice: Notice,
  ): Boolean {
    if (!areEnabled(context)) return false
    val alerted = context.getSharedPreferences("openbeacon_notices", Context.MODE_PRIVATE)
    val showOnce = notice.slot in shownOnce
    val shownBefore = showOnce && alerted.getBoolean(notice.slot.key, false)
    val now = System.currentTimeMillis()
    val alertedAtKey = "${notice.slot.key}.alertedAt"
    val quiet = shownBefore || notice.slot == NoticeSlot.LOCATION_SERVICES && now - alerted.getLong(alertedAtKey, 0L) in 0 until QUIET_MILLIS
    val manager = NotificationManagerCompat.from(context)
    val id = notice.slot.id
    val body = context.getString(notice.body)
    if (shownBefore) {
      val showing = manager.activeNotifications.firstOrNull { it.id == id } ?: return true
      if (showing.notification.extras.getCharSequence(NotificationCompat.EXTRA_TEXT)?.toString() == body) return true
    }
    createSharingChannel(context)
    val intent =
      notice.link?.let { Intent(Intent.ACTION_VIEW, Uri.parse(it)).setPackage(context.packageName) }
        ?: context.packageManager.getLaunchIntentForPackage(context.packageName)
    manager.notify(
      id,
      NotificationCompat
        .Builder(context, CHANNEL_ID)
        .setContentTitle(context.getString(notice.title))
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setSmallIcon(R.drawable.openbeacon_notification_icon)
        .setColor(ContextCompat.getColor(context, R.color.openbeacon_notification_color))
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setOnlyAlertOnce(true)
        .setSilent(quiet)
        .setAutoCancel(true)
        .setContentIntent(intent?.let { PendingIntent.getActivity(context, id, it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT) })
        .apply {
          if (notice.slot == NoticeSlot.LOCATION_SERVICES) {
            addAction(
              0,
              context.getString(R.string.openbeacon_notice_location_services_turn_on),
              PendingIntent.getActivity(
                context,
                id,
                Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
              ),
            )
          }
        }.build(),
    )
    if (showOnce) {
      alerted
        .edit()
        .putBoolean(notice.slot.key, true)
        .apply { if (!quiet) putLong(alertedAtKey, now) }
        .apply()
    }
    return true
  }

  fun showEvent(
    context: Context,
    kind: EventNoticeKind,
    key: String,
    title: String,
    body: String?,
    groupName: String?,
    link: String,
  ): Boolean {
    val manager = NotificationManagerCompat.from(context)
    val channelName = context.getString(kind.channel?.title ?: R.string.openbeacon_notice_channel)
    val channel = kind.channel
    if (channel != null) {
      manager.createNotificationChannel(
        NotificationChannelCompat
          .Builder(channel.id, channel.importance)
          .setName(channelName)
          .setDescription(context.getString(channel.description))
          .build(),
      )
    } else {
      createSharingChannel(context)
    }
    val channelId = channelId(kind)
    if (!isChannelEnabled(context, channelId)) return false
    val id = key.hashCode()
    val intent =
      PendingIntent.getActivity(
        context,
        id,
        Intent(Intent.ACTION_VIEW, Uri.parse(link)).setPackage(context.packageName),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
      )
    val group = "openbeacon_group_$channelId"
    val builder =
      NotificationCompat
        .Builder(context, channelId)
        .setGroup(group)
        .setContentTitle(title)
        .setSubText(groupName)
        .setSmallIcon(R.drawable.openbeacon_notification_icon)
        .setColor(ContextCompat.getColor(context, R.color.openbeacon_notification_color))
        .setCategory(NotificationCompat.CATEGORY_STATUS)
        .setOnlyAlertOnce(true)
        .setAutoCancel(true)
        .setContentIntent(intent)
    if (body != null) builder.setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
    if (kind == EventNoticeKind.PLACES_CHANGED) builder.addAction(R.drawable.openbeacon_notification_icon, context.getString(R.string.openbeacon_places_changed_manage), intent)
    manager.notify(kind.tag, id, builder.build())
    manager.notify(
      SUMMARY_TAG,
      summaryId(channelId),
      NotificationCompat
        .Builder(context, channelId)
        .setGroup(group)
        .setGroupSummary(true)
        .setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
        .setOnlyAlertOnce(true)
        .setContentTitle(channelName)
        .setSmallIcon(R.drawable.openbeacon_notification_icon)
        .setColor(ContextCompat.getColor(context, R.color.openbeacon_notification_color))
        .setAutoCancel(true)
        .setContentIntent(
          context.packageManager.getLaunchIntentForPackage(context.packageName)?.let {
            PendingIntent.getActivity(context, channelId.hashCode(), it, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
          },
        ).build(),
    )
    return true
  }

  fun clearEvents(
    context: Context,
    keepSecurityAlerts: Boolean,
  ) {
    val manager = NotificationManagerCompat.from(context)
    val cleared = EventNoticeKind.entries.filter { it.aboutOthers || !keepSecurityAlerts }
    manager.activeNotifications
      .filter { active -> cleared.any { it.tag == active.tag } }
      .forEach { manager.cancel(it.tag, it.id) }
    cleared.map(::channelId).distinct().forEach { manager.cancel(SUMMARY_TAG, summaryId(it)) }
  }

  private fun channelId(kind: EventNoticeKind) = kind.channel?.id ?: CHANNEL_ID

  private fun summaryId(channelId: String) = channelId.hashCode()

  private fun createSharingChannel(context: Context) {
    NotificationManagerCompat.from(context).createNotificationChannel(
      NotificationChannelCompat
        .Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_HIGH)
        .setName(context.getString(R.string.openbeacon_notice_channel))
        .setDescription(context.getString(R.string.openbeacon_notice_channel_description))
        .setShowBadge(false)
        .build(),
    )
  }

  fun dismiss(
    context: Context,
    slot: NoticeSlot,
  ) {
    NotificationManagerCompat.from(context).cancel(slot.id)
    if (slot in shownOnce) {
      context.getSharedPreferences("openbeacon_notices", Context.MODE_PRIVATE).edit().remove(slot.key).apply()
    }
  }
}
