package expo.modules.openbeacontracking.drives

class NewestFixes {
  private var newestElapsedNanos = Long.MIN_VALUE

  @Synchronized
  fun <T> after(
    fixes: List<T>,
    elapsedNanos: (T) -> Long,
  ): List<T> =
    fixes.sortedBy(elapsedNanos).filter { fix ->
      (elapsedNanos(fix) > newestElapsedNanos).also { newer -> if (newer) newestElapsedNanos = elapsedNanos(fix) }
    }
}
