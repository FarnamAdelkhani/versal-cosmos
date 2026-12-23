# Vitis HLS flow for the COSMOS kernel. Configured through environment variables:
#   COSMOS_PE     processing elements (default 16)
#   COSMOS_EXACT  1 = FP32 sqrt/divide cores, 0 = table (default)
#   COSMOS_MHZ    target clock (default 250)
#   COSMOS_FLOW   comma list of csim,csynth,cosim,impl (default csim,csynth)
# SPDX-License-Identifier: Apache-2.0
proc opt {name default} { global env; if {[info exists env($name)]} {return $env($name)}; return $default }
set pe    [opt COSMOS_PE 16]
set exact [opt COSMOS_EXACT 0]
set mhz   [opt COSMOS_MHZ 250]
set flow  [split [opt COSMOS_FLOW csim,csynth] ,]
set root  [file normalize [file join [file dirname [info script]] .. ..]]
set part  xcvm1802-vsva2197-2MP-e-S

set out [file join $root build hls]
file mkdir $out
cd $out
set tag "pe${pe}_x${exact}_${mhz}"
foreach f {cosim impl} { if {[lsearch $flow $f] >= 0} {append tag _$f} }
set flags "-DCOSMOS_PE=$pe -DCOSMOS_EXACT_RSQRT=$exact"
open_project -reset $tag
set_top cosmos_force
add_files     $root/hardware/hls/cosmos_kernel.cpp -cflags $flags
add_files -tb $root/hardware/testbench/tb_cosmos.cpp -cflags $flags
add_files -tb $root/hardware/testbench/golden
open_solution -reset s1 -flow_target vivado
set_part $part
create_clock -period [expr {1000.0 / $mhz}] -name default
if {[lsearch $flow csim]   >= 0} {csim_design -argv $root/hardware/testbench/golden}
if {[lsearch $flow csynth] >= 0} {csynth_design}
if {[lsearch $flow cosim]  >= 0} {cosim_design -rtl verilog -argv "$root/hardware/testbench/golden quick"}
if {[lsearch $flow impl]   >= 0} {export_design -flow impl -rtl verilog -format ip_catalog}
exit
