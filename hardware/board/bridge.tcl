# Persistent JTAG memory access for scripts/board.js. Listens on loopback for one client.
# Requests are single lines: "r <addr> <words> <file>", "w <addr> <words> <file>", "q".
# SPDX-License-Identifier: Apache-2.0
proc serve {ch} {
    if {[gets $ch line] < 0} { if {[eof $ch]} {set ::done 1}; return }
    if {[catch {
        lassign $line op addr words file
        switch -- $op {
            r {mrd -force -bin -file $file $addr $words}
            w {mwr -force -bin -file $file $addr $words}
            q {set ::done 1}
            default {error "unknown request"}
        }
    } why]} {puts $ch "err [string map {\n { }} $why]"} else {puts $ch ok}
    flush $ch
}
proc accept {ch host port} { fconfigure $ch -buffering line -translation lf; fileevent $ch readable [list serve $ch] }
if {[catch {
    connect -url tcp:127.0.0.1:3121
    after 1000
    set f {name =~ "*xcvm1802*"}
    if {[llength [targets -target-properties -filter $f]] != 1} {error "Expected exactly one XCVM1802"}
    targets -set -filter $f
    set s [socket -server accept -myaddr 127.0.0.1 0]
    puts "PORT [lindex [fconfigure $s -sockname] 2]"
    flush stdout
    vwait ::done
    disconnect
} why]} {puts "FATAL $why"; flush stdout; exit 1}
exit 0
