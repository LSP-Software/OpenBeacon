package expo.modules.openbeacontracking.drives

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import expo.modules.openbeacontracking.TrackingRuntime
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit

class SpeedLimitPackWorker(
  context: Context,
  parameters: WorkerParameters,
) : Worker(context, parameters) {
  override fun doWork(): Result {
    val request =
      PackRequest(
        regionId = inputData.getString(REGION_ID) ?: return Result.failure(),
        build = inputData.getString(BUILD) ?: return Result.failure(),
        url = inputData.getString(URL) ?: return Result.failure(),
        size = inputData.getLong(SIZE, -1),
        sha256 = inputData.getString(SHA256) ?: return Result.failure(),
      )
    val context = applicationContext
    val update =
      SpeedLimitPackUpdater(TrackingRuntime.speedLimitPackStore(context)) {
        !isStopped &&
          TrackingRuntime.isDriveDetectionOn(context) &&
          !TrackingRuntime.driveRecorder(context).recording &&
          isUnmetered(context)
      }.update(request)
    return when {
      update != PackUpdate.Failed && update != PackUpdate.NotAllowed -> Result.success()
      !TrackingRuntime.isDriveDetectionOn(context) -> Result.success()
      runAttemptCount + 1 >= MAX_ATTEMPTS -> Result.failure()
      else -> Result.retry()
    }
  }

  companion object {
    private const val WORK_NAME = "openbeacon-speed-limit-pack"
    private const val REGION_ID = "regionId"
    private const val BUILD = "build"
    private const val URL = "url"
    private const val SIZE = "size"
    private const val SHA256 = "sha256"
    private const val MAX_ATTEMPTS = 3
    private const val FIRST_RETRY_HOURS = 1L

    fun isUnmetered(context: Context): Boolean {
      val connectivity = context.getSystemService(ConnectivityManager::class.java) ?: return false
      val capabilities = connectivity.getNetworkCapabilities(connectivity.activeNetwork) ?: return false
      return capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
    }

    fun enqueue(context: Context, request: PackRequest) {
      val tag = "$WORK_NAME:${request.regionId}:${request.sha256}"
      val work =
        OneTimeWorkRequestBuilder<SpeedLimitPackWorker>()
          .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.UNMETERED).build())
          .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, FIRST_RETRY_HOURS, TimeUnit.HOURS)
          .addTag(tag)
          .setInputData(
            workDataOf(
              REGION_ID to request.regionId,
              BUILD to request.build,
              URL to request.url,
              SIZE to request.size,
              SHA256 to request.sha256,
            ),
          ).build()
      val manager = WorkManager.getInstance(context)
      val queued = manager.getWorkInfosForUniqueWork(WORK_NAME)
      queued.addListener(
        {
          val sameQueued =
            runCatching { queued.get() }.getOrNull().orEmpty().any { !it.state.isFinished && tag in it.tags }
          manager.enqueueUniqueWork(
            WORK_NAME,
            if (sameQueued) ExistingWorkPolicy.KEEP else ExistingWorkPolicy.REPLACE,
            work,
          )
        },
        Executor { it.run() },
      )
    }

    fun cancel(context: Context) {
      WorkManager.getInstance(context).cancelUniqueWork(WORK_NAME)
    }
  }
}
