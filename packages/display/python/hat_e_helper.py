#!/usr/bin/env python3
# The HAT (E) helper of card 3.2 (ADR-0021; defaults in ADR-0018, row "HAT (E) helper").
#
# The Node adapter (`packages/display/src/adapters/hat-e/`) starts this script as a child
# process with a fixed interpreter, fixed arguments and no shell:
#
#   python3 -I -B hat_e_helper.py present [--timeout SECONDS] [--fast]   < 192000 packed bytes
#   python3 -I -B hat_e_helper.py power-off
#   python3 -I -B hat_e_helper.py check
#
# `present` reads exactly 192,000 bytes from standard input (the output of `packNibbles`: two
# pixels for each byte, the left pixel in the high nibble, panel codes 0, 1, 2, 3, 5, 6), then
# runs the official driver: init, display(buffer), and sleep (0x07 0xA5, then module_exit, which
# cuts PWR). `power-off` only cuts PWR (the deep sleep command cannot reach a panel without
# power, and a new process cannot know if the panel has power). `check` (card 3.4) only looks
# for the Python modules of the driver (spidev, gpiozero, PIL) with `importlib.util.find_spec`:
# it imports nothing, so it does not load the driver and does not touch a pin (the driver makes
# its GPIO pin objects when it loads, `epdconfig.py`).
#
# Differences from the official demo (the driver files are unchanged; the helper wraps them):
# - A timeout on the whole operation (SIGALRM, default 120 s): the driver waits for BUSY with
#   no timeout.
# - After the refresh command (0x12), BUSY must be seen low (busy) before the power-off command
#   (0x02). If BUSY never goes low, the panel did not start the refresh: the helper stops and
#   does not report a success.
# - On a timeout, an error, SIGTERM or SIGINT, the helper tries the deep sleep and then ALWAYS
#   cuts PWR (module_exit, then the PWR pin directly) before it exits with a non-zero code.
# - `--fast` writes 0x07 instead of 0x03 to register 0x30 (about 15 s instead of about 30 s on
#   the panel, ADR-0009 "Measured on the panel"). Default: off (the driver default) [PROPOSED].
#
# Exit codes (the Node adapter maps them, `exit-codes.ts`):
#   0  the panel shows the frame, it is in deep sleep and PWR is cut
#   2  wrong arguments (argparse)
#   3  standard input is not exactly 192,000 bytes (the panel was not touched)
#   4  the driver cannot load (spidev, gpiozero or Pillow is missing, or the GPIO or SPI
#      devices cannot be opened, for example another program uses the pins); PWR unknown
#   5  the panel init failed; PWR cut
#   6  timeout (BUSY stayed low); PWR cut
#   7  BUSY did not go low after the refresh command; PWR cut
#   8  an other error during the transfer or the refresh; PWR cut
#   9  stopped by SIGTERM or SIGINT; PWR cut
#   10 PWR could not be cut (this code replaces all the others except 2, 3, 4 and 11)
#   11 stopped (timeout, SIGTERM or SIGINT) while the driver loaded: PWR was not touched by
#      this process, but an earlier run can have left it high; PWR unknown
#   12 `check`: a Python module of the driver is missing (the panel was not touched)
#
# The helper never stops on a closed stderr (for example, the Node process stopped): a failed
# log line does not stop the sleep and the PWR cut.

import argparse
import os
import signal
import sys
import time

FRAME_BYTES = 800 * 480 // 2

EXIT_OK = 0
EXIT_USAGE = 2
EXIT_BAD_INPUT = 3
EXIT_DRIVER_UNAVAILABLE = 4
EXIT_INIT_FAILED = 5
EXIT_TIMEOUT = 6
EXIT_BUSY_NEVER_LOW = 7
EXIT_REFRESH_FAILED = 8
EXIT_TERMINATED = 9
EXIT_POWER_NOT_CUT = 10
EXIT_STOPPED_DURING_LOAD = 11
EXIT_MODULES_MISSING = 12

# The Python modules that the driver imports, and the Debian package of each (Raspberry Pi OS).
DRIVER_MODULES = (("spidev", "python3-spidev"), ("gpiozero", "python3-gpiozero"), ("PIL", "python3-pil"))

DEFAULT_TIMEOUT_S = 120.0

CMD_REFRESH = 0x12
CMD_POWER_OFF = 0x02
CMD_REFRESH_MODE = 0x30
REFRESH_MODE_FAST = 0x07

# After 0x12, the time that the helper waits for the panel to set BUSY low before it decides
# that the refresh did not start. The driver reads BUSY once, at once; this grace only adds
# reads while BUSY is still high.
BUSY_START_GRACE_S = 0.2


class Abort(Exception):
    code = EXIT_REFRESH_FAILED


class Timeout(Abort):
    code = EXIT_TIMEOUT


class BusyNeverLow(Abort):
    code = EXIT_BUSY_NEVER_LOW


class Terminated(Abort):
    code = EXIT_TERMINATED


def log(message):
    # Python ignores SIGPIPE: a write to a closed pipe raises BrokenPipeError. A log line must
    # never stop the cleanup, so on the first failed write, stderr goes to /dev/null (also the
    # file descriptor, so the flush at exit cannot fail and change the exit code).
    try:
        sys.stderr.write("hat_e_helper: %s\n" % message)
        sys.stderr.flush()
    except Exception:
        try:
            devnull = os.open(os.devnull, os.O_WRONLY)
            os.dup2(devnull, 2)
            os.close(devnull)
            sys.stderr = open(os.devnull, "w")
        except Exception:
            pass


def load_driver():
    # `-I` does not put the folder of the script on sys.path: add it, so the vendored package
    # `waveshare_epd` (next to this file) is found, and nothing from the current folder is.
    here = os.path.dirname(os.path.realpath(__file__))
    if here not in sys.path:
        sys.path.insert(0, here)
    from waveshare_epd import epdconfig, epd7in3e

    return epdconfig, epd7in3e


def cut_power(epdconfig):
    """module_exit (SPI close, RST, DC and PWR low); if it fails, the PWR pin directly."""
    try:
        epdconfig.module_exit()
        return True
    except BaseException as error:  # also a late signal must not stop the cut
        log("module_exit failed: %r" % (error,))
    try:
        epdconfig.digital_write(epdconfig.PWR_PIN, 0)
        return True
    except BaseException as error:
        log("the PWR pin could not be set low: %r" % (error,))
        return False


def install_guards(epdconfig, epd, fast):
    """Wraps the driver without a change to its files: BUSY check after 0x12, FAST byte."""
    state = {"last_command": None, "data_after_command": 0, "refresh_sent": False, "saw_low": False}

    original_read = epdconfig.digital_read
    original_command = epd.send_command
    original_data = epd.send_data

    def digital_read(pin):
        value = original_read(pin)
        if pin != epdconfig.BUSY_PIN or not state["refresh_sent"] or state["saw_low"]:
            return value
        # BUSY is polled as a level, so the end of the refresh (BUSY high again) cannot be lost.
        # The opposite case is the risk: a BUSY that is still high because the panel did not
        # start yet. Read again for a short time before the driver takes it as "done".
        deadline = time.monotonic() + BUSY_START_GRACE_S
        while value != 0 and time.monotonic() < deadline:
            time.sleep(0.005)
            value = original_read(pin)
        if value == 0:
            state["saw_low"] = True
        return value

    def send_command(command):
        if command == CMD_POWER_OFF and state["refresh_sent"] and not state["saw_low"]:
            raise BusyNeverLow("BUSY did not go low after the refresh command 0x12")
        state["last_command"] = command
        state["data_after_command"] = 0
        if command == CMD_REFRESH:
            state["refresh_sent"] = True
            state["saw_low"] = False
        original_command(command)

    def send_data(data):
        if fast and state["last_command"] == CMD_REFRESH_MODE and state["data_after_command"] == 0:
            data = REFRESH_MODE_FAST
        state["data_after_command"] += 1
        original_data(data)

    # ReadBusyH calls `epdconfig.digital_read` through the module, and TurnOnDisplay and init
    # call `self.send_command` / `self.send_data`: the instance attributes come first.
    epdconfig.digital_read = digital_read
    epd.send_command = send_command
    epd.send_data = send_data


def on_signal(exception, message):
    def handler(signum, frame):
        # The first stop wins: a second Ctrl+C, SIGTERM or alarm must not interrupt the cleanup
        # (for example the log line of the first one).
        signal.setitimer(signal.ITIMER_REAL, 0)
        for other in (signal.SIGTERM, signal.SIGINT, signal.SIGALRM):
            signal.signal(other, signal.SIG_IGN)
        raise exception(message)

    return handler


def present(frame, timeout_s, fast):
    signal.signal(signal.SIGTERM, on_signal(Terminated, "stopped by SIGTERM"))
    signal.signal(signal.SIGINT, on_signal(Terminated, "stopped by SIGINT"))
    signal.signal(signal.SIGALRM, on_signal(Timeout, "timeout: the panel did not finish in %g s (BUSY stayed low)" % timeout_s))
    signal.setitimer(signal.ITIMER_REAL, timeout_s)

    epdconfig = None
    epd = None
    phase = "load"
    code = EXIT_OK
    try:
        try:
            epdconfig, epd7in3e = load_driver()
        except Abort:
            raise
        except BaseException as error:
            log("the driver cannot load: %r" % (error,))
            phase = "unavailable"
            raise
        epd = epd7in3e.EPD()
        install_guards(epdconfig, epd, fast)
        phase = "init"
        if epd.init() != 0:
            raise RuntimeError("init returned an error")
        phase = "refresh"
        epd.display(frame)
    except Abort as error:
        log("%s (phase %s)" % (error, phase))
        code = error.code
    except BaseException as error:
        if phase == "unavailable":
            code = EXIT_DRIVER_UNAVAILABLE
        else:
            log("%r (phase %s)" % (error, phase))
            code = EXIT_INIT_FAILED if phase in ("load", "init") else EXIT_REFRESH_FAILED
    finally:
        # From here on, nothing stops the cleanup: no timer, no SIGTERM or SIGINT.
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGALRM, signal.SIG_IGN)

    if epdconfig is None:
        # The driver did not load, so this process did not set PWR high. But a stop during the
        # load (timeout or signal) must not report "PWR cut": an earlier run can have left PWR
        # high, and the adapter then runs power-off.
        if phase == "load" and code in (EXIT_TIMEOUT, EXIT_TERMINATED):
            return EXIT_STOPPED_DURING_LOAD
        return code
    if epd is not None:
        try:
            epd.sleep()  # 0x07 0xA5, 2 s, module_exit
        except BaseException as error:
            log("the sleep command failed: %r" % (error,))
    if not cut_power(epdconfig):
        return EXIT_POWER_NOT_CUT
    return code


def power_off():
    signal.signal(signal.SIGTERM, signal.SIG_IGN)
    signal.signal(signal.SIGINT, signal.SIG_IGN)
    try:
        epdconfig, _ = load_driver()
    except BaseException as error:
        log("the driver cannot load: %r" % (error,))
        return EXIT_DRIVER_UNAVAILABLE
    return EXIT_OK if cut_power(epdconfig) else EXIT_POWER_NOT_CUT


def check_modules():
    import importlib.util

    missing = []
    for name, package in DRIVER_MODULES:
        if name in sys.modules:
            # A module that is already loaded (or blocked with None) needs no search.
            found = sys.modules[name] is not None
        else:
            try:
                found = importlib.util.find_spec(name) is not None
            except (ImportError, ValueError):
                found = False
        if not found:
            missing.append((name, package))
    if missing:
        log("missing Python modules: %s (install: sudo apt install %s)" % (", ".join(name for name, _ in missing), " ".join(package for _, package in missing)))
        return EXIT_MODULES_MISSING
    return EXIT_OK


def read_frame():
    data = sys.stdin.buffer.read(FRAME_BYTES + 1)
    if len(data) != FRAME_BYTES:
        return None
    return data


def positive_seconds(text):
    value = float(text)
    if not value > 0:
        raise argparse.ArgumentTypeError("must be a positive number of seconds")
    return value


def main(argv):
    parser = argparse.ArgumentParser(prog="hat_e_helper.py", description="Operates the Waveshare 7.3in HAT (E) through the official driver.")
    modes = parser.add_subparsers(dest="mode", required=True)
    present_parser = modes.add_parser("present", help="show the 192000 packed bytes of standard input, then sleep and cut PWR")
    present_parser.add_argument("--timeout", type=positive_seconds, default=DEFAULT_TIMEOUT_S, help="seconds for the whole operation (default 120)")
    present_parser.add_argument("--fast", action="store_true", help="register 0x30 = 0x07 instead of the driver default 0x03")
    modes.add_parser("power-off", help="cut PWR (RST, DC and PWR low)")
    modes.add_parser("check", help="look for the Python modules of the driver; touches no pin")
    args = parser.parse_args(argv)

    if args.mode == "power-off":
        return power_off()
    if args.mode == "check":
        return check_modules()
    frame = read_frame()
    if frame is None:
        log("standard input must be exactly %d bytes" % FRAME_BYTES)
        return EXIT_BAD_INPUT
    return present(frame, args.timeout, args.fast)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
