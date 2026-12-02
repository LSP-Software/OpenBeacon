import Foundation

var failures = 0
try runFlightDetectorChecks(casesPath: CommandLine.arguments[1]) { passed, message in
  if !passed {
    failures += 1
    print("FAIL: \(message)")
  }
}
if failures > 0 {
  print("\(failures) flight detector check(s) failed")
  exit(1)
}
print("Flight detector checks passed")
