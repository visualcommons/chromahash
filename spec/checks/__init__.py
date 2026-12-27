"""The checks `spec/validate.py` runs, one module per subject."""

passed = 0
failed = 0


def check(condition: bool, label: str) -> None:
    """Record and print one check."""
    global passed, failed
    if condition:
        passed += 1
        print(f"  ok    {label}")
    else:
        failed += 1
        print(f"  FAIL  {label}")
