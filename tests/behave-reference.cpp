// Prints BehavePlus surface fire results for tests/behave-reference.json. Build against firelab/behave:
//   g++ -O1 -std=c++14 -Isrc/behave tests/behave-reference.cpp $(ls src/behave/*.cpp | grep -v client.cpp)
// (run from a checkout of https://github.com/firelab/behave with this file copied in), then ./a.out > behave-reference.json
#include <iostream>
#include <cstdio>
#include "behaveRun.h"
#include "fuelModels.h"
int main(){
  FuelModels fm; SpeciesMasterTable sp; BehaveRun b(fm, sp);
  int models[] = {101,102,104,121,122,142,145,147,161,165,183,188,203};
  double moist[3][5] = {{3,4,5,30,60},{6,7,8,60,90},{10,11,12,120,150}};
  double winds[] = {0,5,15};
  double slopes[] = {0,40}; // percent
  double wdirs[] = {0,90}; // relative to upslope
  printf("[\n");
  bool first=true;
  for(int m: models) for(auto &mo: moist) for(double w: winds) for(double s: slopes) for(double wd: wdirs){
    if (s==0 && wd!=0) continue;
    b.surface.updateSurfaceInputs(m, mo[0],mo[1],mo[2],mo[3],mo[4], FractionUnits::Percent,
      w, SpeedUnits::MilesPerHour, WindHeightInputMode::DirectMidflame, wd,
      WindAndSpreadOrientationMode::RelativeToUpslope, s, SlopeUnits::Percent, 0,
      0, FractionUnits::Percent, 0, LengthUnits::Feet, 0, FractionUnits::Fraction);
    b.surface.doSurfaceRunInDirectionOfMaxSpread();
    printf("%s{\"fuel\":%d,\"m\":[%g,%g,%g,%g,%g],\"wind_mph\":%g,\"slope_pct\":%g,\"wind_dir\":%g,\"ros_ftmin\":%.6g,\"dir\":%.6g,\"lw\":%.6g,\"fl_ft\":%.6g,\"ib_btuftfs\":%.6g}\n",
      first?"":",", m, mo[0],mo[1],mo[2],mo[3],mo[4], w, s, wd,
      b.surface.getSpreadRate(SpeedUnits::FeetPerMinute), b.surface.getDirectionOfMaxSpread(),
      b.surface.getFireLengthToWidthRatio(), b.surface.getFlameLength(LengthUnits::Feet),
      b.surface.getFirelineIntensity(FirelineIntensityUnits::BtusPerFootPerSecond));
    first=false;
  }
  printf("]\n");
}
