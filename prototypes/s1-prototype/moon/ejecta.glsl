// 整段弧脊同时成为面光源。粒子只向外运动一次，按行进距离消隐，不回落、不重生。
void eject(vec2 center, float radius) {
  float unit = sqrt(uRes.x*uRes.y/1320000.);
  vec2 pole = uRes*uAnchor-center;
  float angle = (aSeed.x-.5)*.92;
  float along = radius*sin(angle)/unit;
  float age = uImpact.z-.36-.00086*abs(along)-.17*aSeed.w;
  if (age<=0. || age>3.16) {
    gl_Position = vec4(2.,2.,0.,1.);
    return;
  }
  float front = 330.*(1.-exp(-age*.91));
  float ray = .5+.5*cos(61.*angle+1.2*sin(117.*angle));
  float extent = mix(.22,1.03,pow(aSeed.y,.56));
  float distance = front*(extent+.12*ray*aSeed.w);
  // 速度分层，稀疏亮粒率先脱离主波，月面轮廓在飞散后仍然可辨。
  if (aSeed.z>.94) distance *= 1.16+.46*aSeed.w;
  float theta = atan(pole.y,pole.x)+angle+age*(aSeed.w-.5)*.035;
  vec2 pos = center+vec2(cos(theta),sin(theta))*(radius+distance*unit);
  gl_Position = vec4(pos/uRes*vec2(2.,-2.)+vec2(-1.,1.),0.,1.);
  float envelope = smoothstep(.02,.31,age)*(1.-smoothstep(.74,3.16,age));
  vHue = mix(.95,.36,aSeed.y);
  vAlpha = uIntensity*envelope*(.31+.62*aSeed.z)*(.64+.35*ray);
  gl_PointSize = uDpr*(.95+1.76*aSeed.z+.63*envelope);
}
