# Run the HLS flow. Example: .\hardware\scripts\hls.ps1 -PE 16 -Flow csim,csynth,cosim
# SPDX-License-Identifier: Apache-2.0
param(
    [ValidateSet(4,8,16,32,64,128)][int]$PE = 16,
    [ValidateSet(0,1)][int]$Exact = 0,
    [ValidateRange(100,500)][int]$MHz = 250,
    [ValidateSet('csim','csynth','cosim','impl')][string[]]$Flow = @('csim','csynth'),
    [string]$Vitis = $(if ($env:XILINX_VITIS) { $env:XILINX_VITIS } else { 'C:\AMD\2026.2\Vitis' })
)
$ErrorActionPreference = 'Stop'
$run = Join-Path $Vitis 'bin\vitis-run.bat'
if (!(Test-Path $run)) { throw "vitis-run not found under $Vitis. Pass -Vitis <install>\Vitis." }
$log = Join-Path $PSScriptRoot '..\..\build\hls'
New-Item -ItemType Directory -Force $log | Out-Null
$env:COSMOS_PE = $PE; $env:COSMOS_EXACT = $Exact; $env:COSMOS_MHZ = $MHz; $env:COSMOS_FLOW = $Flow -join ','
$work = Join-Path $log "work_pe${PE}_x${Exact}_${MHz}_$($Flow -join '')"
New-Item -ItemType Directory -Force $work | Out-Null
& $run --mode hls --work_dir $work --tcl (Join-Path $PSScriptRoot 'hls.tcl')
if ($LASTEXITCODE) { throw "HLS flow failed ($LASTEXITCODE)" }
