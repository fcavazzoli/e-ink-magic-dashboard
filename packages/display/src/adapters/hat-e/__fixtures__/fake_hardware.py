# Fake hardware for the test of the HAT (E) helper on a computer without the panel (card 3.2).
#
#   python3 -I -B fake_hardware.py <scenario.json> <trace.json> <hat_e_helper.py> [helper args...]
#
# It puts fake `spidev`, `gpiozero` and `PIL` modules in `sys.modules`, makes the board detection
# of the vendored `epdconfig.py` find a Raspberry Pi, makes `time.sleep` return at once, and then
# runs the real helper with the real vendored driver files. The fakes record what goes on the
# wire: each SPI write with the level of DC (0 = command, 1 = data), each change of RST, DC and
# PWR, and the open and close of SPI. They simulate BUSY from the commands that the panel gets.
# At the end, the trace is written to <trace.json> and the exit code of the helper is kept.
#
# Scenario fields:
#   busy:  "normal" | "stuck-low-after-refresh" | "never-low-after-refresh" | "stuck-low-at-init"
#   fail:  null | "sleep-command" | "transfer" | "spi-close" | "pwr-off" | "no-spidev"
#   slowLoad: seconds (real time) that the first GPIO pin of the driver import takes (a slow
#             import of gpiozero on the Pi 2), so a timeout or a signal can come during the load

import json
import runpy
import subprocess
import sys
import time
import types

RST, DC, BUSY, PWR = 17, 25, 24, 18
BUSY_LOW_READS = 3

scenario_path, trace_path, helper_path = sys.argv[1], sys.argv[2], sys.argv[3]
helper_args = sys.argv[4:]
with open(scenario_path) as f:
    scenario = json.load(f)
busy_mode = scenario.get("busy", "normal")
fail = scenario.get("fail")
slow_load = scenario.get("slowLoad", 0)

real_sleep = time.sleep
time.sleep = lambda seconds: None

events = []
pins = {}
state = {"busy_low_reads": 0, "busy_stuck": False, "spi_open": False}


def record_pin(pin, value):
    if pins.get(pin) != value:
        events.append({"pin": pin, "value": value})
    previous = pins.get(pin)
    pins[pin] = value
    if pin == RST and previous == 0 and value == 1:
        # The end of a hardware reset: the panel is busy for a short time.
        if busy_mode == "stuck-low-at-init":
            state["busy_stuck"] = True
        else:
            state["busy_low_reads"] = BUSY_LOW_READS


def on_command(command):
    if command in (0x04, 0x02):
        state["busy_low_reads"] = BUSY_LOW_READS
    elif command == 0x12:
        if busy_mode == "stuck-low-after-refresh":
            state["busy_stuck"] = True
        elif busy_mode == "never-low-after-refresh":
            state["busy_low_reads"] = 0
        else:
            state["busy_low_reads"] = BUSY_LOW_READS


def busy_level():
    if state["busy_stuck"]:
        if not state.get("announced"):
            # The test of SIGTERM waits for this line before it stops the helper.
            state["announced"] = True
            sys.stderr.write("fake_hardware: BUSY stuck low\n")
            sys.stderr.flush()
        real_sleep(0.001)  # no hot loop while the helper waits for its timeout
        return 0
    if state["busy_low_reads"] > 0:
        state["busy_low_reads"] -= 1
        return 0
    return 1


# --- spidev ---------------------------------------------------------------------------------
class SpiDev:
    def __init__(self):
        self.max_speed_hz = 0
        self.mode = 0

    def open(self, bus, device):
        state["spi_open"] = True
        events.append({"spi": "open", "bus": bus, "device": device})

    def _write(self, data):
        data = bytes(bytearray(data))
        if not state["spi_open"]:
            raise OSError("SPI is not open")
        if pins.get(DC, 0) == 0:
            for command in data:
                if fail == "sleep-command" and command == 0x07:
                    raise OSError("fake SPI error on the sleep command")
                events.append({"command": command})
                on_command(command)
        else:
            last = events[-1] if events else None
            if last is not None and "data" in last:
                last["data"] += data.hex()
            else:
                events.append({"data": data.hex()})

    def writebytes(self, data):
        self._write(data)

    def writebytes2(self, data):
        if fail == "transfer":
            raise OSError("fake SPI error during the transfer")
        self._write(data)

    def close(self):
        if fail == "spi-close":
            raise OSError("fake SPI close error")
        if state["spi_open"]:
            events.append({"spi": "close"})
        state["spi_open"] = False


spidev = types.ModuleType("spidev")
spidev.SpiDev = SpiDev
if fail != "no-spidev":
    sys.modules["spidev"] = spidev
else:
    sys.modules["spidev"] = None  # `import spidev` raises ImportError


# --- gpiozero -------------------------------------------------------------------------------
class LED:
    def __init__(self, pin, initial_value=False):
        if slow_load and not state.get("loaded_slowly"):
            state["loaded_slowly"] = True
            real_sleep(slow_load)
        self.pin = pin
        record_pin(pin, 1 if initial_value else 0)

    def on(self):
        record_pin(self.pin, 1)

    def off(self):
        if fail == "pwr-off" and self.pin == PWR:
            raise OSError("fake GPIO error on PWR")
        record_pin(self.pin, 0)

    def close(self):
        pass


class Button:
    def __init__(self, pin, pull_up=True):
        self.pin = pin

    @property
    def value(self):
        return busy_level()

    def close(self):
        pass


gpiozero = types.ModuleType("gpiozero")
gpiozero.LED = LED
gpiozero.Button = Button
sys.modules["gpiozero"] = gpiozero

# --- Pillow (the helper never calls getbuffer) ----------------------------------------------
pil = types.ModuleType("PIL")
pil_image = types.ModuleType("PIL.Image")
pil.Image = pil_image
sys.modules["PIL"] = pil
sys.modules["PIL.Image"] = pil_image


# --- board detection of epdconfig.py --------------------------------------------------------
class FakeCpuinfo:
    def __init__(self, args, **kwargs):
        if args != "cat /proc/cpuinfo | grep Raspberry":
            raise AssertionError("unexpected subprocess: %r" % (args,))

    def communicate(self):
        return ("Model\t\t: Raspberry Pi 2 Model B Rev 1.1\n", None)


subprocess.Popen = FakeCpuinfo

# --- run the helper -------------------------------------------------------------------------
sys.argv = [helper_path] + helper_args
code = 0
try:
    runpy.run_path(helper_path, run_name="__main__")
except SystemExit as exit_:
    code = exit_.code if isinstance(exit_.code, int) else (0 if exit_.code is None else 1)
finally:
    with open(trace_path, "w") as f:
        json.dump({"events": events, "pins": {str(k): v for k, v in pins.items()}, "spiOpen": state["spi_open"]}, f)
sys.exit(code)
